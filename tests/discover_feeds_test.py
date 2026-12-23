"""Offline checks for the Monday lead collector."""
import datetime as dt
import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
feeds = runpy.run_path(str(ROOT / 'scripts/discover-feeds.py'))
registry = json.loads((ROOT / 'research/discovery-sources.json').read_text())
sources = {s['id']: s for s in registry['sources'] if 'feed' in s}
today = dt.date(2026, 12, 16)
catalog = {'funds': [{'id': 'one', 'name': 'Council', 'website': 'https://council.test',
                      'enrichment': {'programs': [{'id': 'a', 'name': 'Tree grants',
                          'application': {'url': 'https://council.test/apply'}, 'evidence': []}]}}]}


def federal(ids, count=2):
    def fetch(url, body):
        start = body['startRecordNum']
        return json.dumps({'data': {'startRecord': start, 'hitCount': count, 'oppHits': [
            {'id': ids[start], 'number': 'number', 'title': 'Tree grants', 'agency': 'Council',
             'oppStatus': 'posted', 'closeDate': '01/01/2027'}]}})
    return fetch


class Collection(unittest.TestCase):
    def test_registry_contract_and_download_boundary(self):
        self.assertEqual(sources.keys(), feeds['ADAPTERS'].keys())
        for source in sources.values():
            self.assertEqual(source['access']['cost'], 'free')
            self.assertTrue(source['feed'].startswith('https://'))
        for url in ['http://data.ca.gov/', 'https://unlisted.invalid/']:
            with self.assertRaises(ValueError):
                feeds['download'](url)

    def test_federal_pagination_changes_and_partial_failure(self):
        source = sources['grants-gov']
        read = feeds['collect']
        prior, counts = read(source, {}, today, federal(['1', '2']))
        self.assertEqual(counts['new'], 2)
        self.assertEqual(read(source, prior, today, federal(['1', '2']))[1]['unchanged'], 2)
        with self.assertRaises(ValueError):
            read(source, prior, today, federal(['1', '1']))
        prior['1']['hash'] = 'old'
        rows, result = read(source, prior, today, federal(['1'], 1))
        self.assertEqual((result['changed'], result['missing']), (1, 1))
        self.assertFalse(rows['2']['present'])
        self.assertEqual(rows['2']['status'], 'posted')
        self.assertEqual(read(source, rows, today, federal(['1', '2']))[1]['changed'], 1)

    def test_failed_fetch_keeps_prior_records_without_reasserting_them(self):
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)
            selected = [sources['grants-gov']]
            def state():
                return json.loads((root/'discovery.json').read_text())
            feeds['run'](root, selected, catalog, today, federal(['1', '2']))
            before = state()['snapshots']['grants-gov']
            def broken(url, body=None):
                return b'<rss><channel><item><title>Training</title><link>https://example.org/x</link></item></channel></rss>' if body is None else b'{}'
            result = feeds['run'](root, selected + [sources['ukri-opportunities']], catalog,
                                  today + dt.timedelta(days=1), broken)
            self.assertEqual(result['grants-gov']['priorRetained'], 2)
            self.assertEqual(result['ukri-opportunities']['new'], 1)
            self.assertEqual(state()['snapshots']['grants-gov'], {**before, 'failed': True})
            self.assertEqual([row['title'] for row in state()['leads']], ['Training'])

    def test_csv_only_keeps_public_fields_and_excludes_closed_listings(self):
        def fetch(url):
            if url.endswith('.csv'):
                return ('\ufeffPortalID,Title,AgencyDept,GrantURL,Status,OpenDate,ApplicationDeadline,LastUpdated,Type,ChangeNotes,ContactInfo\n'
                        '123,"Trees, water",Agency,https://example.org/call,closed,,,,grant,,private\n').encode()
            return json.dumps({'result': {'resources': [{'name': 'Updated Daily', 'url':'https://publish.data.ca.gov/records.csv'}]}})
        records, _ = feeds['collect'](sources['ca-grants-portal'], {}, today, fetch)
        self.assertNotIn('private', json.dumps(records))
        self.assertEqual(records['123']['title'], 'Trees, water')
        self.assertEqual(feeds['review_queue']({'ca': {'records': records}}, catalog), [])

    def test_brazil_combines_program_rows_without_inventing_eligibility(self):
        header = 'ID_PROGRAMA;NOME_PROGRAMA;DESC_ORGAO_SUP_PROGRAMA;SIT_PROGRAMA;DT_PROG_INI_RECEB_PROP;DT_PROG_FIM_RECEB_PROP;MODALIDADE_PROGRAMA;NATUREZA_JURIDICA_PROGRAMA;UF_PROGRAMA'
        row = '123;Cultura;Estado;DISPONIBILIZADO;01/12/2026;16/12/2026;A;'
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as z:
            z.writestr('siconv_programa.csv', '\n'.join([header, row+'OSC;RJ', row+'Público;SP',
              row+'OSC;RJ', row.replace('16/12','15/12')+'OSC;BA']))
        records, counts = feeds['collect'](sources['br-transferegov'], {}, today, lambda url:data.getvalue())
        self.assertEqual(counts['new'], 1)
        self.assertEqual([w[-2:] for w in records['123']['windows']], [('OSC','RJ'), ('Público','SP')])

    def test_ethereum_missing_dates_and_ukri_empty_or_unsafe_feed(self):
        row = {'id':'a','title':'Build','status':'open','operatingOrganizations':[], 'fundingType':'grant'}
        data = json.dumps({'total':1, 'page':1, 'items':[row]})
        records, _ = feeds['collect'](sources['karma-gap'], {}, today, lambda url:data)
        self.assertEqual(records['a']['milestones'], [])
        for raw in (b'<rss/>', b'<!DOCTYPE rss><rss/>'):
            with self.assertRaises(ValueError):
                feeds['collect'](sources['ukri-opportunities'], {}, today, lambda url:raw)

    def test_same_round_keeps_both_sources_and_different_rounds_remain_separate(self):
        def listing(key, closes):
            return feeds['lead'](key, 'Tree grants', 'Council', 'https://council.test/apply',
                                 'open', closes=closes, changedOn='2026-12-16', lastSeen='2026-12-16')
        snapshots = {'x': {'records': {'alpha':listing('alpha','01/30/2027')}},
                     'y': {'records': {'1':listing('1','2027-01-30'), '2':listing('2','2027-02-28')}}}
        rows = feeds['review_queue'](snapshots, catalog)
        self.assertEqual([len(row['sources']) for row in rows], [2, 1])
        self.assertEqual(rows[0]['catalogCandidates'], {'funders':['one'], 'programs':['one::a']})


if __name__ == '__main__':
    unittest.main()
