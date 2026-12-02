export interface UiPreferences { autoOpenDiff:boolean; temporaryHistory:boolean }
export const preferenceKeys={autoOpenDiff:'diff.autoOpen',temporaryHistory:'chat.temporaryHistory'} as const;
export interface PreferenceConfig {get<T>(key:string,fallback:T):T;update(key:string,value:boolean):Promise<void>}
/** Settings owner only; message state and file-change tracking remain untouched. */
export class UiPreferencesController {
    private writes:Promise<void>=Promise.resolve();
    constructor(private readonly config:()=>PreferenceConfig){}
    read():UiPreferences {const c=this.config();return {autoOpenDiff:c.get(preferenceKeys.autoOpenDiff,true),temporaryHistory:c.get(preferenceKeys.temporaryHistory,false)};}
    async set(key:unknown,value:unknown):Promise<UiPreferences>{
        if(typeof key!=='string'||!Object.prototype.hasOwnProperty.call(preferenceKeys,key)||typeof value!=='boolean')throw Error('Invalid display preference');
        const next=this.writes.catch(()=>undefined).then(()=>this.config().update(preferenceKeys[key as keyof UiPreferences],value));this.writes=next;await next;return this.read();
    }
}
