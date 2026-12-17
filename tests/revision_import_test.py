"""Synthetic local revisions replay archived examples; no source verification is claimed."""
import copy
import datetime
import hashlib
import json
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / 'scripts'))
from revision_import import INDEX, digest, encoded, load_history, read, replace
from importlib.util import spec_from_file_location, module_from_spec
spec = spec_from_file_location('revise_program', REPO / 'scripts/revise-program.py')
cli = module_from_spec(spec)
spec.loader.exec_module(cli)


def rename_archives(root):
    """Name normalization archives, newest first."""
    paths = sorted((root / 'research/maintenance-history').glob('name-normalization-*/renames.json'), reverse=True)
    return [json.loads(path.read_text()) for path in paths]


def rewind_names(root, catalog, archive):
    """Set back the names one normalization pass changed, in the inputs and the catalog."""
    funders = {row['after']: row['before'] for row in archive['funders']}
    programs = {(row['fundId'], row['programId']): row for row in archive['programs']}

    def funder_names(value):
        if isinstance(value, str):
            return funders.get(value, value)
        if isinstance(value, list):
            return [funder_names(item) for item in value]
        if isinstance(value, dict):
            return {key: funder_names(item) for key, item in value.items()}
        return value

    def program_name(fund_id, program):
        row = programs.get((fund_id, program['id']))
        if row and program['name'] != row['before']:
            if program['name'] != row['after']:
                raise AssertionError('Unexpected program name: ' + fund_id + ' ' + program['id'])
            program['name'] = row['before']

    for path in sorted({row['path'] for row in archive['programs']}):
        document = read(root, path)
        if isinstance(document, list):
            for record in document:
                for program in record['programs']:
                    program_name(record['sourceRecordId'], program)
        else:
            document = funder_names(document)
            for row in document['funds']:
                for program in row['enrichment']['programs']:
                    program_name(row['fund']['id'], program)
            for row in document.get('programAdditions', []):
                program_name(row['sourceRecordId'], row['program'])
        (root / path).write_bytes(encoded(document))
    catalog['funds'] = funder_names(catalog['funds'])
    for fund in catalog['funds']:
        for row in archive['programs']:
            if row['fundId'] == fund['id'] and row['after'] == fund.get('program'):
                fund['program'] = row['before']
        for program in (fund.get('enrichment') or {}).get('programs', []):
            program_name(fund['id'], program)


def rewind_revision(root, catalog, revision):
    for edit in reversed(revision['edits']):
        document = read(root, edit['path'])
        replace(document, edit['keys'], edit['before'])
        (root / edit['path']).write_bytes(encoded(document))
    for path, expected in revision['beforeFileSha256'].items():
        if hashlib.sha256((root / path).read_bytes()).hexdigest() != expected:
            # Some original inputs escaped Unicode. Recover those exact
            # bytes, retaining the archived hash as the authority.
            escaped = (json.dumps(read(root, path), ensure_ascii=True, indent=2) + '\n').encode()
            if hashlib.sha256(escaped).hexdigest() != expected:
                raise AssertionError('Rewound input differs from its archived hash: ' + path)
            (root / path).write_bytes(escaped)
    index = next(i for i, f in enumerate(catalog['funds']) if f['id'] == revision['fundId'])
    catalog['funds'][index] = revision['priorFundRecord']
    (root / 'research/revisions' / (revision['id'] + '.json')).unlink()


def rewind_journal(root):
    """Return a copy to the empty journal the synthetic replays start from.

    Undo the repository's real revisions newest first, check each input against the hash
    its archive recorded before that revision, and regenerate the catalog from the
    restored inputs. Restored records keep their displayed program.
    """
    _, history = load_history(root)
    if not history:
        return
    catalog = read(root, 'dist/data/funders.json')
    while history and history[-1]['reviewedOn'] > '2026-12-07':
        rewind_revision(root, catalog, history.pop())
    # CodeSupply was appended after the journaled state. Verify and undo that
    # append on this temporary copy before checking the archived input hashes.
    discovery = read(root, 'research/maintenance-history/discovery-2026-11-30/preservation.json')
    addition = discovery['addition']
    manifest_path = 'research/supplemental-funders.json'
    conditions_path = 'research/program-conditions.json'
    manifest = read(root, manifest_path)
    conditions = read(root, conditions_path)
    december7 = read(root, 'research/maintenance-history/discovery-2026-12-07/preservation.json')
    for rows, expected in ((manifest['funds'], december7['fundAdditions']),
                           (conditions['conditions'], december7['conditionAdditions'])):
        if rows[-len(expected):] != expected:
            raise AssertionError('December 7 additions differ from their archive')
        del rows[-len(expected):]
    count = len(december7['newFundIds'])
    if [row['id'] for row in catalog['funds'][-count:]] != december7['newFundIds']:
        raise AssertionError('December 7 catalog identities differ from their archive')
    del catalog['funds'][-count:]
    catalog.update(december7['priorTopLevel'])
    targeted = read(root, 'research/maintenance-history/discovery-2026-12-03/preservation.json')
    targeted_addition = targeted['addition']
    new_fund_count = len(targeted['newFundIds'])
    if [row['fund']['id'] for row in manifest['funds'][-new_fund_count:]] != targeted['newFundIds']:
        raise AssertionError('New December discovery identities differ from their archive')
    del manifest['funds'][-new_fund_count:]
    if manifest['programAdditions'].pop() != targeted_addition:
        raise AssertionError('December discovery program addition differs from its archive')
    fund_conditions = conditions['conditions']
    targeted_checks = targeted['conditionAdditions']
    if fund_conditions[-len(targeted_checks):] != targeted_checks:
        raise AssertionError('December discovery screening conditions differ from their archive')
    del fund_conditions[-len(targeted_checks):]
    del catalog['funds'][-new_fund_count:]
    act = next(row for row in catalog['funds'] if row['id'] == targeted['fundId'])
    act_sources = act['enrichment']['sources']
    if (act['enrichment']['programs'].pop() != targeted_addition['program']
            or act_sources[-len(targeted_addition['sources']):] != targeted_addition['sources']):
        raise AssertionError('December discovery ACT program or sources differ from their archive')
    del act_sources[-len(targeted_addition['sources']):]
    act.update(targeted['priorTopLevel'])

    fund = next(row['enrichment'] for row in manifest['funds'] if row['fund']['id'] == discovery['fundId'])
    if fund['programs'].pop() != addition['program']:
        raise AssertionError('CodeSupply addition differs from its archive')
    for rows, expected in ((fund['sources'], addition['sources']), (conditions['conditions'], addition['conditions'])):
        if rows[-len(expected):] != expected:
            raise AssertionError('CodeSupply evidence or conditions differ from their archive')
        del rows[-len(expected):]
    (root / manifest_path).write_bytes(encoded(manifest))
    (root / conditions_path).write_bytes(encoded(conditions))
    archives = rename_archives(root)
    for position, revision in reversed(list(enumerate(history))):
        # A rename pass is undone just before the last revision that preceded it.
        for archive in archives:
            if position == archive['journalLengthAtRename'] - 1:
                rewind_names(root, catalog, archive)
        rewind_revision(root, catalog, revision)
    (root / INDEX).write_bytes(encoded({'version': 1, 'revisions': []}))
    (root / 'dist/data/funders.json').write_text(json.dumps(catalog, ensure_ascii=False, separators=(',', ':')))
    subprocess.run(['python3', 'scripts/import-data.py'], cwd=root, check=True, capture_output=True)
    cli.validate(root, write_screening=True)
    funds = {f['id']: f for f in read(root, 'dist/data/funders.json')['funds']}
    expected = {f['id']: f for f in catalog['funds']}
    # A funder revised more than once rewinds to the record before its first revision.
    earliest = {}
    for revision in history:
        earliest.setdefault(revision['fundId'], revision['priorFundRecord'])
    for fund_id, prior in earliest.items():
        # The expected archived record also includes the name passes rewound
        # above. Later revisions began after those passes, older ones before.
        if funds[fund_id] != expected[fund_id]:
            raise AssertionError('Rewound record differs from its archive: ' + fund_id)


class Revisions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.template = tempfile.TemporaryDirectory(prefix='funding-revision-template-')
        for path in ['research', 'scripts', 'dist']:
            shutil.copytree(REPO / path, Path(cls.template.name) / path,
                            ignore=shutil.ignore_patterns('models', 'assets', 'fund-vectors.*', '__pycache__'))
        rewind_journal(Path(cls.template.name))

    @classmethod
    def tearDownClass(cls):
        cls.template.cleanup()

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='funding-revision-test-')
        self.root = Path(self.directory.name)
        for path in ['research', 'scripts', 'dist']:
            shutil.copytree(Path(self.template.name) / path, self.root / path,
                            ignore=shutil.ignore_patterns('__pycache__'))

    def tearDown(self):
        self.directory.cleanup()

    def funds(self):
        return read(self.root, 'dist/data/funders.json')['funds']

    def bytes(self):
        return {p.relative_to(self.root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                for folder in ['research', 'dist/data'] for p in (self.root / folder).rglob('*') if p.is_file()}

    def proposal(self, example=0, id='test-revision'):
        old = read(self.root, 'research/maintenance-history/manual-thursday-2026-10-29/proposals.json')['proposals'][example]
        fund = next(f for f in self.funds() if f['id'] == old['fundId'])
        program = copy.deepcopy(next(p for p in fund['enrichment']['programs'] if p['id'] == old['programId']))
        program.update(copy.deepcopy(old['after']))
        url = old['sourceEvidence'][-1]['url']
        program['evidence'].append({'url':url, 'fields':['application','unknowns'],
                                    'note':'Synthetic test replay of archived proposal; not a live review.', 'checkedOn':'2026-10-30'})
        return {'version':1,'id':id,'fundId':fund['id'],'programId':old['programId'],
                'expectedFundSha256':digest(fund),'afterProgram':program,'reviewedOn':'2026-10-30',
                'reason':'Synthetic integration replay; no production change or source verification.',
                'sources':[{'url':url,'title':'Synthetic review fixture','checkedOn':'2026-10-30'}]}

    def test_dry_run_and_two_archived_examples(self):
        before = self.bytes()
        p = self.proposal()
        report = cli.stage(self.root,p)
        self.assertFalse(report['appliedToLocalCheckout'])
        self.assertEqual(before,self.bytes())
        original = copy.deepcopy(self.funds())
        cli.stage(self.root,p,True)
        cli.stage(self.root,self.proposal(1,'test-keeling'),True)
        _,history = load_history(self.root)
        self.assertEqual(len(history),2)
        for r in history:
            self.assertEqual(r['priorFundRecord'],next(f for f in original if f['id']==r['fundId']))
            current=next(f for f in self.funds() if f['id']==r['fundId'])
            self.assertEqual(current['verifiedOn'],r['priorFundRecord']['verifiedOn'])
            self.assertEqual(current['enrichment']['researchedOn'],r['priorFundRecord']['enrichment']['researchedOn'])
            for s in r['priorFundRecord']['enrichment']['sources']:
                self.assertIn(s,current['enrichment']['sources'])
        emergent=next(f for f in self.funds() if f['id']==p['fundId'])
        self.assertEqual(emergent['access'],'future')
        self.assertEqual(emergent['deadlineDate'],None)
        keeling=next(f for f in self.funds() if f['id']=='local-climate-curve')
        self.assertEqual(keeling['access'],'closed')
        self.assertIsNone(keeling['deadlineDate'])
        subprocess.run(['python3','scripts/import-data.py'],cwd=self.root,check=True,capture_output=True)
        cli.validate(self.root)
        # The immutable audit view recovers both previous full records after updates.
        code="import {beforeProgramRevisions} from './scripts/revision-history.mjs';import fs from 'node:fs'; const d=JSON.parse(fs.readFileSync('dist/data/funders.json'));console.log(JSON.stringify(beforeProgramRevisions(d,new URL('./',import.meta.url)).funds));"
        recovered=json.loads(subprocess.check_output(['node','--input-type=module','-e',code],cwd=self.root))
        self.assertEqual(recovered,original)
        shutil.copytree(REPO/'tests',self.root/'tests',ignore=shutil.ignore_patterns('__pycache__'))
        historical=['manual-discovery','manual-freshness','history-import','history-verification','region-tags']
        result=subprocess.run(['node','--test']+['tests/'+name+'.test.mjs' for name in historical],
                              cwd=self.root,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)


    def test_rejected_proposals_leave_all_data_unchanged(self):
        before=self.bytes()
        for kind in ['stale','identity','noop','evidence','bad-date','invalid-route','screening','missing-source','backdated-review','malformed-evidence','malformed-source']:
            with self.subTest(kind=kind):
                p=self.proposal()
                if kind=='stale':p['expectedFundSha256']='0'*64
                elif kind=='identity':p['afterProgram']['id']='another-program'
                elif kind=='noop':p['afterProgram']=next(f for f in self.funds() if f['id']==p['fundId'])['enrichment']['programs'][0]
                elif kind=='evidence':p['afterProgram']['evidence']=[]
                elif kind=='bad-date':p['reviewedOn']='2026-02-30'
                elif kind=='invalid-route':p['afterProgram']['application']['route']='invented'
                elif kind=='screening':p['afterProgram']['applicants']['requirements'].append('Synthetic changed eligibility')
                elif kind=='missing-source':p['sources']=[]
                elif kind=='backdated-review':
                    p['reviewedOn']='2020-01-01';p['sources'][0]['checkedOn']='2020-01-01';p['afterProgram']['evidence'][-1]['checkedOn']='2020-01-01'
                elif kind=='malformed-evidence':p['afterProgram']['evidence']=['invalid']
                elif kind=='malformed-source':p['sources']=['invalid']
                with self.assertRaises((ValueError,subprocess.CalledProcessError)):
                    cli.stage(self.root,p,True)
                self.assertEqual(self.bytes(),before)

    def test_duplicate_stale_and_sequential_revisions(self):
        p=self.proposal()
        cli.stage(self.root,p,True)
        before=self.bytes()
        with self.assertRaisesRegex(ValueError,'Duplicate'):
            cli.stage(self.root,p,True)
        stale=copy.deepcopy(p);stale['id']='stale-second'
        with self.assertRaisesRegex(ValueError,'Stale'):
            cli.stage(self.root,stale,True)
        self.assertEqual(self.bytes(),before)
        second=self.proposal(id='test-second')
        second['afterProgram']['application']['note']+=' Synthetic second review.'
        cli.stage(self.root,second,True)
        _,history=load_history(self.root)
        self.assertEqual(history[1]['priorFundRecord']['enrichment']['programs'][0],history[0]['afterProgram'])

    def test_appended_program_target_retains_all_source_versions(self):
        fund=next(f for f in self.funds() if f['id']=='recOExYwWRXF9whgo')
        program=copy.deepcopy(next(p for p in fund['enrichment']['programs'] if p['id']=='isoc-ccc-catalyst'))
        program['application']['note']+=' Synthetic review fixture.'
        url=program['application']['url']
        program['evidence'].append({'url':url,'fields':['application'],'checkedOn':'2026-10-30','note':'Synthetic fixture'})
        p={'version':1,'id':'test-appended','fundId':fund['id'],'programId':program['id'],
           'expectedFundSha256':digest(fund),'reviewedOn':'2026-10-30','reason':'Synthetic fixture',
           'afterProgram':program,'sources':[{'url':url,'title':'Synthetic version','checkedOn':'2026-10-30'}]}
        cli.stage(self.root,p,True)
        after=next(f for f in self.funds() if f['id']==fund['id'])
        for source in fund['enrichment']['sources']:self.assertIn(source,after['enrichment']['sources'])
        cli.validate(self.root)

    def test_screening_replacement_and_same_day_answer_invalidation(self):
        p=self.proposal()
        p['afterProgram']['applicants']['requirements'].append('Synthetic new eligibility requirement')
        p['afterProgram']['evidence'][-1]['fields'].append('applicants')
        url=p['sources'][0]['url']
        p['screening']={'conditions':[{'fundId':p['fundId'],'programId':p['programId'],'id':'new-rule',
                        'category':'legal','kind':'prerequisite','requirement':'Synthetic eligibility requirement',
                        'sourceUrl':url,'checkedOn':'2026-10-30'}], 'rules':[]}
        old_conditions=read(self.root,'research/program-conditions.json')['conditions']
        cli.stage(self.root,p,True)
        current=read(self.root,'research/program-conditions.json')['conditions']
        self.assertEqual([c['id'] for c in current if c['fundId']==p['fundId']],['new-rule'])
        _,history=load_history(self.root)
        old_edit=next(e for e in history[0]['edits'] if e['path']=='research/program-conditions.json')
        self.assertEqual(old_edit['before'],old_conditions)
        second=self.proposal(id='same-day-change')
        second['screening']=copy.deepcopy(p['screening'])
        second['screening']['conditions'][0]['requirement']='Different condition on the same day'
        with self.assertRaisesRegex(ValueError,'new ID'):
            cli.stage(self.root,second,True)
        second['screening']['conditions'][0]['id']='replacement-rule'
        cli.stage(self.root,second,True)

    def test_invalid_screening_and_archive_tampering(self):
        p=self.proposal()
        p['screening']={'conditions':[], 'rules':[{'fundId':p['fundId'],'programId':p['programId'],'checkedOn':'2026-10-30','field':'invented'}]}
        before=self.bytes()
        with self.assertRaises(subprocess.CalledProcessError):cli.stage(self.root,p,True)
        self.assertEqual(before,self.bytes())
        p=self.proposal();cli.stage(self.root,p,True)
        index=read(self.root,INDEX);path=self.root/index['revisions'][0]['path']
        path.write_bytes(path.read_bytes()+b' ')
        with self.assertRaisesRegex(ValueError,'checksum'):load_history(self.root)
        with self.assertRaises(subprocess.CalledProcessError):cli.validate(self.root)

    def test_screening_in_multi_digit_source_file_is_retired_and_generated(self):
        rule=read(self.root,'research/expanded-eligibility-10.json')['rules'][0]
        fund=next(f for f in self.funds() if f['id']==rule['fundId'])
        program=copy.deepcopy(next(p for p in fund['enrichment']['programs'] if p['id']==rule['programId']))
        program['applicants']['requirements'].append('Synthetic replacement eligibility for integration testing')
        url=rule['sourceUrl']
        program['evidence'].append({'url':url,'fields':['applicants'],'checkedOn':'2026-10-30','note':'Synthetic fixture'})
        proposal={'version':1,'id':'multi-digit-screening','fundId':fund['id'],'programId':program['id'],
                  'expectedFundSha256':digest(fund),'reviewedOn':'2026-10-30','reason':'Synthetic fixture',
                  'afterProgram':program,'sources':[{'url':url,'title':'Synthetic fixture','checkedOn':'2026-10-30'}],
                  'screening':{'conditions':[],'rules':[]}}
        cli.stage(self.root,proposal,True)
        for path in ['research/expanded-eligibility-10.json','dist/data/eligibility-rules.json']:
            self.assertFalse(any(r['fundId']==fund['id'] and r['programId']==program['id'] for r in read(self.root,path)['rules']))
        self.assertFalse(any(r['fundId']==fund['id'] and r['programId']==program['id'] for r in read(self.root,'dist/data/program-conditions.json')['conditions']))
        _,history=load_history(self.root)
        self.assertTrue(any(e['path']=='research/expanded-eligibility-10.json' for e in history[0]['edits']))

    def test_write_failure_rolls_back_local_files(self):
        before=self.bytes();real_replace=cli.os.replace;calls=[]
        def fail_once(a,b):
            calls.append(b)
            if len(calls)==2:raise OSError('Synthetic write failure')
            return real_replace(a,b)
        with patch.object(cli.os,'replace',fail_once):
            with self.assertRaisesRegex(OSError,'Synthetic'):cli.stage(self.root,self.proposal(),True)
        self.assertEqual(self.bytes(),before)

    def test_import_does_not_rotate_unchanged_display_programs_with_clock(self):
        before=copy.deepcopy(self.funds())
        real=datetime.datetime
        class Later(real):
            @classmethod
            def now(cls,tz=None):return cls(2030,1,1,tzinfo=datetime.timezone.utc)
        with patch('datetime.datetime',Later):
            runpy.run_path(str(self.root/'scripts/import-data.py'),run_name='__main__')
        self.assertEqual(self.funds(),before)

    def test_ci_rejects_rewriting_committed_history(self):
        subprocess.run(['git','init','-q'],cwd=self.root,check=True)
        subprocess.run(['git','add',INDEX,'dist/data/funders.json'],cwd=self.root,check=True)
        subprocess.run(['git','-c','commit.gpgsign=false','-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Empty fixture history'],cwd=self.root,check=True)
        base=subprocess.check_output(['git','rev-parse','HEAD'],cwd=self.root,text=True).strip()
        cli.stage(self.root,self.proposal(),True)
        cli.check_base(self.root,base)
        index_bytes=(self.root/INDEX).read_bytes()
        index=read(self.root,INDEX);entry=index['revisions'][0]
        archive_path=self.root/entry['path'];original_archive=archive_path.read_bytes()
        forged=json.loads(original_archive);forged['priorFundRecord']['description']='Wrong prior revision'
        forged['expectedFundSha256']=digest(forged['priorFundRecord'])
        archive_path.write_bytes(encoded(forged));entry['sha256']=hashlib.sha256(archive_path.read_bytes()).hexdigest()
        (self.root/INDEX).write_bytes(encoded(index))
        with self.assertRaisesRegex(ValueError,'exact base'):cli.check_base(self.root,base)
        archive_path.write_bytes(original_archive);(self.root/INDEX).write_bytes(index_bytes)
        subprocess.run(['git','add','research/revisions'],cwd=self.root,check=True)
        subprocess.run(['git','-c','commit.gpgsign=false','-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Fixture revision'],cwd=self.root,check=True)
        committed=subprocess.check_output(['git','rev-parse','HEAD'],cwd=self.root,text=True).strip()
        (self.root/INDEX).write_bytes(encoded({'version':1,'revisions':[]}))
        with self.assertRaisesRegex(ValueError,'append-only'):cli.check_base(self.root,committed)

    def test_ci_accepts_an_independent_archived_append_after_a_revision(self):
        subprocess.run(['git', 'init', '-q'], cwd=self.root, check=True)
        subprocess.run(['git', 'add', INDEX, 'dist/data/funders.json', 'research/maintenance-history'],
                       cwd=self.root, check=True)
        subprocess.run(['git', '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture',
                        '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Base catalog'],
                       cwd=self.root, check=True)
        base = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=self.root, text=True).strip()
        proposal = self.proposal()
        cli.stage(self.root, proposal, True)
        catalog_path = 'dist/data/funders.json'
        catalog = read(self.root, catalog_path)
        fund = next(f for f in catalog['funds'] if f['id'] == proposal['fundId'])
        discovered = read(self.root, 'research/maintenance-history/discovery-2026-11-30/preservation.json')
        addition = discovered['addition']
        fund['enrichment']['programs'].append(addition['program'])
        fund['enrichment']['sources'].extend(addition['sources'])
        fund['additionalSources'].extend(s['url'] for s in addition['sources'])
        (self.root / catalog_path).write_bytes(encoded(catalog))
        with self.assertRaisesRegex(ValueError, 'final revision result'):
            cli.check_base(self.root, base)
        archive = self.root / 'research/maintenance-history/discovery-2030-01-01/preservation.json'
        archive.parent.mkdir()
        archive.write_bytes(encoded({'fundId': fund['id'], 'addition': addition}))
        cli.check_base(self.root, base)
        fund['enrichment']['programs'][0]['application']['note'] = 'Changed after the revision'
        (self.root / catalog_path).write_bytes(encoded(catalog))
        with self.assertRaisesRegex(ValueError, 'final revision result'):
            cli.check_base(self.root, base)

    def test_cli_requires_review_branch_for_local_apply(self):
        subprocess.run(['git','init','-q','-b','main'],cwd=self.root,check=True)
        proposal=self.root/'proposal.json';proposal.write_bytes(encoded(self.proposal()))
        before=self.bytes()
        args=['python3','scripts/revise-program.py',str(proposal),'--root',str(self.root),'--apply']
        result=subprocess.run(args,cwd=self.root,capture_output=True,text=True)
        self.assertNotEqual(result.returncode,0)
        self.assertIn('isolated codex/',result.stderr)
        self.assertEqual(self.bytes(),before)
        subprocess.run(['git','checkout','-qb','codex/fixture'],cwd=self.root,check=True)
        result=subprocess.run(args,cwd=self.root,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertTrue(json.loads(result.stdout)['appliedToLocalCheckout'])


if __name__=='__main__':unittest.main()
