jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import * as fs from 'fs';
import * as path from 'path';
import {TextDecoder} from 'util';
import {SidebarProvider} from '../SidebarProvider';

function sources(directory:string):string[]{return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{const name=path.join(directory,entry.name);return entry.isDirectory()?sources(name):/\.(?:ts|js|css|html)$/.test(name)?[name]:[];});}
test('runtime and webview source files contain valid UTF-8 bytes',()=>{
 const decoder=new TextDecoder('utf-8',{fatal:true});
 const invalid=['src','webview-src','media'].flatMap(sources).filter(name=>{try{decoder.decode(fs.readFileSync(name));return false;}catch{return true;}});
 expect(invalid).toEqual([]);
});
test('sidebar glyphs and report separator cannot regress to Windows mojibake',()=>{
 const sidebar=fs.readFileSync(path.join('src','SidebarProvider.ts'),'utf8');
 expect(sidebar).not.toMatch(/[\u00c2\u00c3\ufffd]/);
 expect(sidebar).toMatch(/id="attachment-btn"[^>]*>&#xff0b;<\/button>/);
 expect(sidebar).toContain('&#x21ba;');
 const provider=Object.create(SidebarProvider.prototype) as any;
 expect(provider.cleanSubagentTitle('Task\uFF08@coder\uFF09')).toBe('Task');
 expect(provider.cleanSubagentTitle('Task (@coder)')).toBe('Task');
 const report=fs.readFileSync(path.join('webview-src','rendering','background-reports.ts'),'utf8');
 expect(report).toContain('\\u203a');expect(report).not.toContain('\ufffd');
});
