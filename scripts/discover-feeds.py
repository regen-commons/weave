"""Collect public funding leads. State is local to the scheduler, never an application catalog."""
import argparse
import csv
import datetime as dt
import fcntl
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import re
import ssl
import sys
import tempfile
import time
from urllib.parse import urlencode, urlsplit, urlunsplit
import xml.etree.ElementTree as ET
import zipfile
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
HOSTS = {
    'api.grants.gov', 'data.ca.gov', 'publish.data.ca.gov', 'api.rfpsear.ch',
    'api-publica.transferegov.gestao.gov.br', 'www.ukri.org',
}
LIMIT = 40_000_000
CA_STORAGE = '83025b28472d6aa2bf5ae59f3724aa78.us.r2.cloudflarestorage.com'


def download(url, body=None, *, storage=False):
    # Only the California portal may redirect to its specific storage account.
    # Never follow a URL from a listing or save signed redirect parameters.
    u = urlsplit(url)
    if u.scheme != 'https' or u.netloc not in ({CA_STORAGE} if storage else HOSTS):
        raise ValueError('unexpected feed host')
    context = ssl.create_default_context(cafile='/etc/ssl/cert.pem' if Path('/etc/ssl/cert.pem').exists() else None)
    for attempt in range(3):
        connection = http.client.HTTPSConnection(u.hostname, timeout=35, context=context)
        try:
            headers = {'User-Agent': 'WeaveFundingResearch/1.0', 'Accept-Encoding': 'identity'}
            if body is not None:
                headers['Content-Type'] = 'application/json'
            connection.request('POST' if body is not None else 'GET', urlunsplit(('', '', u.path, u.query, '')),
                               json.dumps(body) if body is not None else None, headers)
            response = connection.getresponse()
            if response.status == 302 and u.netloc == 'publish.data.ca.gov':
                return download(response.getheader('Location'), storage=True)
            if response.status != 200:
                if response.status not in (429, 500, 502, 503, 504):
                    raise ValueError(f'HTTP {response.status}')
                raise OSError(f'HTTP {response.status}')
            data = response.read(LIMIT + 1)
            if not data or len(data) > LIMIT:
                raise ValueError('empty or oversized feed')
            return data
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)
        finally:
            connection.close()


def clean(value):
    return ' '.join(str(value or '').split())


def link(value):
    u = urlsplit(clean(value))
    if u.scheme not in ('https', 'http') or not u.hostname or u.username or u.password:
        return None
    return urlunsplit((u.scheme, u.netloc.lower(), u.path, u.query, ''))


def lead(key, title, owner, url, status, **terms):
    if not clean(key) or not clean(title) or not clean(status):
        raise ValueError('missing identity, title or status')
    return dict(id=clean(key), title=clean(title), owner=clean(owner), url=link(url),
                status=clean(status), **terms)


def pages(endpoint, fetch, federal):
    offset = 0
    total = None
    seen = set()
    for page in range(1, 201):
        if federal:
            data = json.loads(fetch(endpoint, {'rows': 100, 'startRecordNum': offset,
                                                'oppStatuses': 'forecasted|posted'}))['data']
            rows, count = data['oppHits'], data['hitCount']
            if data['startRecord'] != offset:
                raise ValueError('incorrect Grants.gov page offset')
        else:
            data = json.loads(fetch(endpoint + '?' + urlencode({'limit': 100, 'page': page})))
            rows, count = data['items'], data['total']
            if data['page'] != page:
                raise ValueError('incorrect RFPSear.ch page')
        if total is None:
            total = count
        if not rows or count != total:
            raise ValueError('empty page or changed total during pagination')
        for item in rows:
            key = clean(item['id'])
            if key in seen:
                raise ValueError('duplicate ID across feed pages')
            seen.add(key)
            yield item
        offset += len(rows)
        if offset == total:
            return
        if offset > total:
            break
    raise ValueError('incomplete result set')


def grants(endpoint, fetch, today):
    for row in pages(endpoint, fetch, True):
        yield lead(row['id'], row['title'], row.get('agency') or row.get('agencyName'),
                   'https://www.grants.gov/search-results-detail/' + str(row['id']),
                   row['oppStatus'], number=row['number'], opens=row.get('openDate'), closes=row.get('closeDate'))


def ethereum(endpoint, fetch, today):
    for row in pages(endpoint, fetch, False):
        yield lead(row['id'], row['title'], ', '.join(o['name'] for o in row['operatingOrganizations']),
                   row.get('website') or row.get('applicationUrl'), row['status'], kind=row['fundingType'],
                   updated=row.get('updatedAt'), opens=row.get('opensAt'), milestones=row.get('deadlines', []))


def california(endpoint, fetch, today):
    resources = json.loads(fetch(endpoint))['result']['resources']
    csv_url, = [r['url'] for r in resources if 'updated daily' in r['name'].lower()
                and urlsplit(r['url']).netloc in {'data.ca.gov', 'publish.data.ca.gov'}
                and urlsplit(r['url']).path.endswith('.csv')]
    for row in csv.DictReader(io.StringIO(fetch(csv_url).decode('utf-8-sig')), strict=True):
        yield lead(row['PortalID'], row['Title'], row['AgencyDept'], row['GrantURL'], row['Status'],
                   opens=row['OpenDate'], closes=row['ApplicationDeadline'], updated=row['LastUpdated'],
                   kind=row['Type'], changeNotes=row['ChangeNotes'])


def brazil(endpoint, fetch, today):
    # Rows repeat for different states and legal forms. Preserve the combinations,
    # not their Cartesian product. Earmarked windows are not general intake.
    programs = {}
    with zipfile.ZipFile(io.BytesIO(fetch(endpoint))) as archive:
        info = archive.getinfo('siconv_programa.csv')
        if info.file_size > 1_500_000_000:
            raise ValueError('oversized program archive')
        with archive.open(info) as stream:
            rows = csv.reader(io.TextIOWrapper(stream, encoding='utf-8-sig', newline=''), delimiter=';', strict=True)
            header = next(rows)
            indices = [header.index(name) for name in (
                'ID_PROGRAMA', 'NOME_PROGRAMA', 'DESC_ORGAO_SUP_PROGRAMA', 'SIT_PROGRAMA',
                'DT_PROG_INI_RECEB_PROP', 'DT_PROG_FIM_RECEB_PROP', 'MODALIDADE_PROGRAMA',
                'NATUREZA_JURIDICA_PROGRAMA', 'UF_PROGRAMA')]
            for row in rows:
                key, title, owner, status, start, end, kind, legal, state = (row[i] for i in indices)
                if status != 'DISPONIBILIZADO' or not end or int(end[-4:]) < today.year:
                    continue
                closes = dt.datetime.strptime(end, '%d/%m/%Y').date()
                if closes < today:
                    continue
                if key not in programs:
                    programs[key] = lead(key, title, owner, 'https://api-publica.transferegov.gestao.gov.br/downloads',
                                         status, windows=set())
                programs[key]['windows'].add((start, closes.isoformat(), kind, legal, state))
    for program in programs.values():
        program['windows'] = sorted(program['windows'])
        yield program


def ukri(endpoint, fetch, today):
    raw = fetch(endpoint)
    if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise ValueError('unexpected XML declaration')
    for item in ET.fromstring(raw).findall('./channel/item'):
        url = item.findtext('link')
        yield lead(item.findtext('guid') or url, item.findtext('title'), 'UKRI', url, 'listed',
                   published=item.findtext('pubDate'))


ADAPTERS = {'grants-gov': grants, 'ca-grants-portal': california, 'br-transferegov': brazil,
            'karma-gap': ethereum, 'ukri-opportunities': ukri}


def normalized(value):
    return ' '.join(re.findall(r'\w+', clean(value).casefold()))


def index_catalog(catalog):
    names, hosts, programs, urls = {}, {}, {}, {}
    for fund in catalog['funds']:
        fid = fund['id']
        for name in (fund['name'], fund.get('displayName')):
            if name:
                names.setdefault(normalized(name), set()).add(fid)
        if url := link(fund.get('website')):
            hosts.setdefault(urlsplit(url).hostname.removeprefix('www.'), set()).add(fid)
        for program in fund.get('enrichment', {}).get('programs', []):
            key = fid + '::' + program['id']
            programs.setdefault(normalized(program['name']), set()).add(key)
            for value in [program['application'].get('url'), *(e['url'] for e in program['evidence'])]:
                if url := link(value):
                    urls.setdefault(url.rstrip('/'), set()).add(key)
    return names, hosts, programs, urls


def match(row, index):
    names, hosts, programs, urls = index
    owner, title = normalized(row['owner']), normalized(row['title'])
    url = (row['url'] or '').rstrip('/')
    host = (urlsplit(url).hostname or '').removeprefix('www.')
    fund_ids = names.get(owner, set()) | hosts.get(host, set())
    matches = programs.get(title, set()) | urls.get(url, set())
    return {'funders': sorted(fund_ids), 'programs': sorted(matches)}


def collect(source, previous, today, fetch=download):
    # A source snapshot is accepted only after all pages parsed. Missing items
    # remain in the queue for owner review. Silence is never a closure.
    records = {}
    counts = {'new': 0, 'changed': 0, 'unchanged': 0}
    for row in ADAPTERS[source['id']](source['feed'], fetch, today):
        key = row['id']
        if key in records:
            raise ValueError('duplicate source ID')
        old = previous.get(key)
        fingerprint = hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()
        change = 'new' if not old else 'unchanged' if old['hash'] == fingerprint and old.get('present', True) else 'changed'
        counts[change] += 1
        row.update(hash=fingerprint, lastSeen=today.isoformat(), present=True, change=change,
                   changedOn=old['changedOn'] if change == 'unchanged' else today.isoformat())
        records[key] = row
    if not records:
        raise ValueError('no usable records, verify the source before accepting an empty result')
    missing = {key: dict(previous[key], present=False, change='missing') for key in previous.keys() - records.keys()}
    return {**missing, **records}, {**counts, 'returned': len(records), 'missing': len(missing)}


def review_queue(snapshots, catalog):
    # Combine duplicate listings only with the same program, specific owner URL
    # and round. Keep the source IDs and conflicting terms for inspection.
    index = index_catalog(catalog)
    grouped = {}
    for sid, snapshot in snapshots.items():
        for key, row in snapshot['records'].items():
            if snapshot.get('failed') or not row.get('present', True) or row['status'].lower() == 'closed':
                continue
            ref = sid + ':' + key
            url = row['url']
            cutoff = row.get('closes')
            if cutoff and re.fullmatch(r'\d\d/\d\d/\d{4}', cutoff):
                month, day, year = cutoff.split('/')
                cutoff = f'{year}-{month}-{day}'
            identity = (normalized(row['owner']), normalized(row['title']), url, cutoff)
            specific = url and urlsplit(url).path.strip('/') and row['owner'] and re.match(r'^\d{4}-\d\d-\d\d', cutoff or '')
            group = grouped.setdefault(identity if specific else ref, {
                'title': row['title'], 'owner': row['owner'], 'url': url,
                'catalogCandidates': match(row, index), 'sources': []})
            group['sources'].append({'sourceId': sid, 'itemId': key, 'status': row['status'],
                                     'change': row.get('change'), 'closes': cutoff,
                                     'changedOn': row['changedOn'], 'lastSeen': row['lastSeen']})
    return sorted(grouped.values(), key=lambda group: max(item['changedOn'] for item in group['sources']), reverse=True)


def run(directory, sources, catalog, today, fetch=download):
    path = directory / 'discovery.json'
    state = json.loads(path.read_text()) if path.exists() else {'version': 1, 'snapshots': {}}
    if state['version'] != 1:
        raise ValueError('unsupported discovery state')
    snapshots = state['snapshots']
    report = {}
    for source in sources:
        sid = source['id']
        if source['access']['cost'] != 'free' or source['status'] in ('blocked', 'retired') or not source['cadenceDays']:
            continue
        previous = snapshots.get(sid, {}).get('records', {})
        try:
            records, counts = collect(source, previous, today, fetch)
        except (OSError, ValueError, KeyError, TypeError, IndexError, http.client.HTTPException,
                csv.Error, ET.ParseError, zipfile.BadZipFile) as exc:
            report[sid] = {'error': type(exc).__name__, 'detail': str(exc)[:140], 'priorRetained': len(previous)}
            if sid in snapshots:
                snapshots[sid]['failed'] = True
            continue
        snapshots[sid] = {'checkedOn': today.isoformat(), 'records': records}
        report[sid] = counts
    state.update(attemptedOn=today.isoformat(), results=report, leads=review_queue(snapshots, catalog))
    # One atomic checkpoint includes both the evidence and the review queue.
    with tempfile.NamedTemporaryFile(dir=directory, mode='w', delete=False) as tmp:
        try:
            json.dump(state, tmp, ensure_ascii=False)
            tmp.flush()
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state-dir', required=True, type=Path)
    parser.add_argument('--source', choices=ADAPTERS, action='append', help='Retry only these feeds')
    args = parser.parse_args()
    directory = args.state_dir.expanduser().resolve()
    if directory.is_relative_to(ROOT) and not directory.is_relative_to(ROOT / '.cache'):
        parser.error('use a private state directory outside the checkout or under .cache')
    registry = json.loads((ROOT / 'research/discovery-sources.json').read_text())
    feeds = {s['id']: s for s in registry['sources'] if s.get('feed')}
    if feeds.keys() != ADAPTERS.keys():
        parser.error('feed registry and adapters disagree')
    catalog = json.loads((ROOT / 'dist/data/funders.json').read_text())
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    csv.field_size_limit(3_000_000)
    with (directory / 'discovery.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        sources = [feeds[s] for s in dict.fromkeys(args.source or feeds)]
        report = run(directory, sources, catalog, dt.datetime.now(ZoneInfo('America/Los_Angeles')).date())
    print(json.dumps(report, indent=2))
    return int(not report or any('error' in result for result in report.values()))


if __name__ == '__main__':
    sys.exit(main())
