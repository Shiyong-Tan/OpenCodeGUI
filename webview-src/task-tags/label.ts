// Local, bounded phrase ranking; labels never require another model request.
const generic = new Set(('please the a an to for of and or but can cannot could you your yours i would like given prepare create make help me us we our this that these those is are be been being with in on at from it its as by do does did have has had will should need want now then also use using implement check inspect review read run test update add change fix get let lets following based task work code file files current currently previous previously existing latest new next last first second same different other another original just still already yet actually really very more most much many some any all each both only about regarding into through over under before after here there what why how whether which who when where again continue start finish done results result output outputs information details process thing things focus discuss options think looks look seems good okay ok sure yes no thanks thank understand instead case cases proposed called named explain investigate determine find happens happened happening question questions something anything everything nothing').split(' '));
type Word = { text: string; index: number; weight: number };
for (const word of 'analyze analyse analysis compare comparison evaluate evaluation assess assessment summarize summary report reports provide include ensure improve generate build examine validate verify'.split(' ')) generic.add(word);
for (const word of 'go ahead proceed carry on it them onwards derive consolidated independent fresh requested remaining corresponding complete completed'.split(' ')) generic.add(word);

function clean(text: string): string {
    return text.slice(0, 4096).replace(/```[\s\S]*?(?:```|$)/g, '')
        .replace(/!?(\[([^\]]+)\])\([^)]*\)/g, '$2')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/[’]/g, "'").replace(/\b([\p{L}]+)'(?:s|re|ve|ll|d|m)\b/gu, '$1')
        .replace(/\b[\p{L}]+n't\b/gu, '').replace(/[*_`#\[\]]/g, '');
}

function rank(text: string): string | undefined {
    let best: { label: string; score: number } | undefined;
    const clauses = clean(text).split(/[.!?;\n,。！？；，]+/).filter(s => s.trim());
    clauses.forEach((clause, clauseIndex) => {
        const tokens = clause.match(/[\p{L}\p{N}]+(?:[-+/][\p{L}\p{N}]+|\+\+)*/gu) || [];
        const words: Word[] = tokens.flatMap((word, index) => {
            if (word.length < 2 || /^\d+$/.test(word) || generic.has(word.toLowerCase())) return [];
            const acronym = /^[A-Z][A-Z0-9/]{1,}$/.test(word);
            const technical = /[-+]|\d/.test(word);
            const weight = acronym ? 8 : technical ? 6 : /(?:tion|sion|ment|ance|ence|sis|metry|graphy)$/i.test(word) ? 4 : word.length >= 7 ? 3 : 1.5;
            return [{ text: word, index, weight }];
        });
        words.forEach((word, index) => {
            const position = Math.max(0, 5 - clauseIndex * 2) + Math.max(0, 2 - word.index * .18);
            const choose = (label: string, score: number) => {
                if (!best || score > best.score) best = { label, score };
            };
            choose(word.text, word.weight + position);
            const next = words[index + 1];
            if (!next || next.index - word.index > 3 || next.text.toLowerCase() === word.text.toLowerCase()) return;
            // Context must be nearby in the same clause, never an unrelated opening word.
            choose(`${word.text} ${next.text}`, Math.max(word.weight, next.weight) + 1.8 +
                Math.min(word.weight, next.weight) * .25 + position - (next.index - word.index - 1) * .8);
        });
    });
    return best?.label;
}

export function taskLabel(text: string): string {
    const lines = text.slice(0, 4096).split('\n');
    const body = lines.filter(line => !line.trim().startsWith('>')).join('\n');
    const plain = clean(body).trim();
    if (/[\u3400-\u9fff]/.test(plain.slice(0, 16))) return plain.replace(/^(请你|请|帮我|麻烦)/, '').slice(0, 8) || '任务';
    return rank(body) || rank(lines.filter(line => line.trim().startsWith('>')).map(line => line.replace(/^\s*>\s?/, '')).join('\n')) || 'Task';
}

// Actions distinguish requests about the same object. They describe labels only,
// never establish message ownership or require a model call.
const actions: Array<[RegExp,string]> = [
    [/\b(?:concise|shorten|condense|simplify|brief|trim)\b/i,'shorten'],
    [/\b(?:font|fonts|typography|typeface)\b/i,'fonts'],
    [/\b(?:derive|derivation|recurrence|recursive)\b/i,'derive'],
    [/\b(?:persist|persistence|save|load|caching)\b/i,'save/load'],
    [/\b(?:validate|validation|verification|verify)\b/i,'verify'],
    [/\b(?:debug|repair|fix|error|broken)\b/i,'fix'],
];
export function taskCaption(prompt:string, titles:readonly string[]=[]):{label:string;locked:boolean} {
    const body=prompt.split('\n').filter(line=>!line.trim().startsWith('>')).join('\n');
    // A dispatch title is already scoped by the accepted background round. It
    // supplies every caption; the prompt is provisional until a title arrives.
    const title=titles.slice(0,16).find(t=>! /^(?:background task|subagent report|task)$/i.test(t.trim())&&taskLabel(t)!=='Task');
    const source=title||body||prompt;
    let label=taskLabel(source);
    const action=actions.find(([pattern])=>pattern.test(clean(source)));
    if(action&&!/[\u3400-\u9fff]/.test(label)){
        const subject=label.split(' ').filter(word=>!actions.some(([pattern])=>pattern.test(word))).join(' ');
        label=subject?`${subject} ${action[1]}`:label;
    }
    return {label:label.slice(0,48),locked:!!title};
}
