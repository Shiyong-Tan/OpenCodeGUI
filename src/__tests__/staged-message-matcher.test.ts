import { StagedMessageMatcher } from '../association/StagedMessageMatcher';

const vector = (score: number) => [[score, Math.sqrt(1 - score * score)]];
function fixture(values: Record<string, number>) {
    const encode = jest.fn(async (text: string, query: boolean) => query ? [[1, 0]] : vector(values[text] ?? .5));
    return { encode, matcher: new StagedMessageMatcher({ encode }) };
}
const candidates = [
    { rootId: 'A', task: 'task A', assistant: 'main A', report: 'report A' },
    { rootId: 'B', task: 'task B', assistant: 'main B', report: 'report B' },
    { rootId: 'C', task: 'task C', assistant: 'main C', report: 'report C' },
];
test('compares every candidate within the first stage and stops before embedding reports', async () => {
    const f = fixture({ 'main A': .91, 'main B': .94, 'main C': .99 });
    expect(await f.matcher.match('A sufficiently detailed new reply', candidates)).toMatchObject({ rootId: 'C', stage: 'assistant' });
    expect(f.encode.mock.calls.filter(([, q]) => !q).map(([text]) => text)).toEqual(['main A', 'main B', 'main C']);
});
test('a close first stage falls through to confirmed reports, then stops', async () => {
    const f = fixture({ 'main A': .9, 'main B': .91, 'main C': .89, 'report A': .98, 'report B': .8, 'report C': .82 });
    expect(await f.matcher.match('A sufficiently detailed new reply', candidates)).toMatchObject({ rootId: 'A', stage: 'report' });
    expect(f.encode.mock.calls.some(([text]) => text.startsWith('task'))).toBe(false);
});
test('task fallback contrasts missing sources without granting a free zero-score win', async () => {
    const f = fixture({ 'main A': .92, 'report A': .91, 'task B': .91, 'task A': .91 });
    expect(await f.matcher.match('A sufficiently detailed new reply', [candidates[0], { rootId: 'B', task: 'task B' }])).toBeUndefined();
});
test('uncertain and short replies abstain; identical text embeddings are reused', async () => {
    const f = fixture({ 'main A': .91, 'main B': .91, 'main C': .91 });
    expect(await f.matcher.match('Done.', candidates)).toBeUndefined();
    expect(f.encode).not.toHaveBeenCalled();
    await f.matcher.match('An unclear but sufficiently long new reply', candidates);
    const count = f.encode.mock.calls.length;
    await f.matcher.match('An unclear but sufficiently long new reply', candidates);
    expect(f.encode).toHaveBeenCalledTimes(count);
});
test('invalid vectors cannot become confident decisions and rejected cache entries are retryable', async () => {
    const encode = jest.fn().mockRejectedValueOnce(Error('worker offline')).mockResolvedValue([[1, 0]]);
    const matcher = new StagedMessageMatcher({ encode });
    await expect(matcher.match('A sufficiently detailed new reply', candidates)).rejects.toThrow('worker offline');
    expect(await matcher.match('A sufficiently detailed new reply', candidates)).toBeUndefined();
    const invalid = new StagedMessageMatcher({ encode: async (_text, q) => q ? [[1, 0]] : [[NaN, 0]] });
    await expect(invalid.match('A sufficiently detailed new reply', candidates)).rejects.toThrow('Non-finite');
});
