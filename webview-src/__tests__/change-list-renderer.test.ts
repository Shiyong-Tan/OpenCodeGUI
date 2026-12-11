import { deriveChangeListPresentation } from '../features/change-list/change-list-renderer';

describe('change-list renderer presentation', () => {
  test('shared files stay visible with explicit provenance instead of a misleading prompt diff',()=>{
    const p=deriveChangeListPresentation({id:'list-A',meta:{kind:'changeList',files:['a.py','shared.py'],sharedFiles:['shared.py']}})!;
    expect(p.shared).toBe(true);expect(p.rows.map(r=>[r.normalizedPath,r.shared])).toEqual([['a.py',false],['shared.py',true]]);
  });
  test('normalizes paths, stats and markdown routing without changing file count', () => {
    const presentation = deriveChangeListPresentation({
      id: 'system:changeList:h1',
      meta: {
        kind: 'changeList',
        files: ['src\\app.ts', 'docs/Guide.MD', null],
        reverted: true,
        commitHead: 'h1',
        commitBase: 'b1',
        statsByPath: { 'src/app.ts': { additions: 123, deletions: 4 } },
      },
    });
    expect(presentation).toMatchObject({ fileCount: 3, reverted: true, deltaColumnWidth: '4ch' });
    expect(presentation?.rows).toEqual([
      expect.objectContaining({ normalizedPath: 'src/app.ts', base: 'app.ts', directory: 'src/', markdown: false, showStats: true }),
      expect.objectContaining({ normalizedPath: 'docs/Guide.MD', base: 'Guide.MD', directory: 'docs/', markdown: true, showStats: false }),
    ]);
  });

  test('rejects non-change-list and empty records', () => {
    expect(deriveChangeListPresentation({ meta: { kind: 'other', files: ['a'] } })).toBeNull();
    expect(deriveChangeListPresentation({ meta: { kind: 'changeList', files: [] } })).toBeNull();
  });
});

test('uncertain related files are read-only for prompt diffs and never display misleading per-prompt line statistics',()=>{
 const p=deriveChangeListPresentation({id:'list-A',meta:{kind:'changeList',files:['known.py','related.py'],unverifiedFiles:['related.py'],settlementPending:true,statsByPath:{'related.py':{additions:20,deletions:4}}}})!;
 expect(p).toMatchObject({unverified:true,settlementPending:true});expect(p.rows[1]).toMatchObject({unverified:true,shared:true,showStats:false});expect(p.rows[0].shared).toBe(false);
});

test('task-reported files use normal colors while Undo and prompt-diff exclusions remain intact',()=>{
 const p=deriveChangeListPresentation({id:'list-A',meta:{kind:'changeList',promptOwned:true,files:['uncertain.py','shared.py'],unverifiedFiles:['uncertain.py'],sharedFiles:['shared.py']}})!;
 expect(p.rows.every(r=>!r.highlightExcluded)).toBe(true);
 expect(p.rows.every(r=>r.shared)).toBe(true);
 expect(p.unverified).toBe(true);expect(p.shared).toBe(true);
});

test('checkpoint status is file-specific and survives saved-card reload without promoting excluded files',()=>{
 const message={id:'list-A',meta:{kind:'changeList',promptOwned:true,files:['saved.py','shared.py','unverified.py'],commitHead:'head',commitBase:'base',sharedFiles:['shared.py'],unverifiedFiles:['unverified.py']}};
 const rows=deriveChangeListPresentation(JSON.parse(JSON.stringify(message)))!.rows;
 expect(rows.map(r=>r.checkpointBound)).toEqual([true,false,false]);
 for(const missing of [{commitHead:''},{commitBase:''},{commitHead:123},{commitHead:' '},{settlementPending:true}]){
  expect(deriveChangeListPresentation({...message,meta:{...message.meta,...missing}})!.rows.every(r=>!r.checkpointBound)).toBe(true);
 }
 expect(rows.every(r=>!r.highlightExcluded)).toBe(true);
});
