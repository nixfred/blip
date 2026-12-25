import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./bridge/mac/imsg-reply", import.meta.url), "utf8");
const start = source.indexOf('JXA = r"""') + 10;
const script = source.slice(start, source.indexOf('\n"""', start)).replace("REACTED_SOURCE", '"^\\\\d+ reactions?$"');
function scene(options: {title?:string; draft?:string; label?:string; focus?:boolean; slow?:boolean; afterFill?:string; noTranscript?:boolean; noPaste?:boolean} = {}) {
  let value=options.draft || "", returns=0, writes=0, clip="", pasted="", hostOnly=false, caretFirst=false;
  const field:any={attributes:{byName:(name:string)=>({value:()=>name === "AXIdentifier" ? "messageBodyField" : name === "AXPlaceholderValue" ? "Reply" : null})}, value:()=>value};
  Object.defineProperty(field,"value",{get:()=>()=>value,set:(text:string)=>{writes++; value=text}});
  const transcript={description:()=>"Reply transcript", path:"window.group"};
  const bubble={description:()=>options.label || "You, hello, 14:05",path:"window.group.child"};
  const other:any={attributes:{byName:(name:string)=>({value:()=>name === "AXIdentifier" ? (options.afterFill === "id" ? "other" : "messageBodyField") : (options.afterFill === "placeholder" ? "iMessage" : "Reply")})}, value:()=>["id","placeholder"].includes(options.afterFill || "") ? value : options.afterFill === "value" ? "different words" : ""};
  const after = () => writes > 0;
  const win={name:()=>after() && options.afterFill === "recipient" ? "other" : options.title || "+15551234567",sheets:[],entireContents:()=>options.noTranscript ? [bubble] : after() && options.afterFill === "transcript" ? [transcript] : [transcript,bubble]};
  const proc={frontmost:()=>options.focus !== false && !(after() && options.afterFill === "front"),windows:[win],attributes:{byName:()=>({value:()=>after() && ["id","placeholder","empty","value"].includes(options.afterFill || "") ? other : field})}};
  const keys:any={CGEventCreateKeyboardEvent:(_:null,code:number,down:boolean)=>({code,down}),CGEventSetFlags(key:any,flags:number){key.flags=flags},
    CGEventPostToPid(_:number,key:any){if(!key.down) return; if(key.code === 36) { returns++; if (!options.slow) value=""; }
      if(key.code === 126) caretFirst=true;
      if(key.code === 9 && key.flags === 0x100000) { pasted=clip; if (!options.noPaste) value=caretFirst ? "\uFFFC "+value : value+"\uFFFC "; }
      if(key.code === 51) value=""; },
    NSPasteboard:{generalPasteboard:{pasteboardItems:{isNil:()=>true},changeCount:1,prepareForNewContentsWithOptions(o:number){hostOnly=o===1},
      writeObjects(what:string){clip=what},get clearContents(){clip="";return 0}}},
    NSArray:{arrayWithObject:(x:string)=>x},NSURL:{fileURLWithPath:(x:string)=>x}};
  const api=new Function("ObjC","$","Application","Automation","delay",script+'; return {send, viewNames};')(
    {import(){}},keys,()=>({processes:{byName:()=>proc}}),
    {getDisplayString:(el:any)=>el.path},()=>{});
  return {api, count:()=>returns, text:()=>value, writes:()=>writes, clipboard:()=>({clip,pasted,hostOnly})};
}
const request={body:"synthetic reply",text:"hello",hhmm:"14:05",polls:1,chatNames:["+15551234567"]};
test("reply JXA refuses a draft, wrong recipient, wrong bubble or lost focus before filling",()=>{
  for (const option of [{draft:"existing draft"},{title:"other person"},{label:"You, other, 14:05"},{focus:false}]) {
    const s=scene(option); expect(s.api.send(request).ok).toBe(false); expect(s.count()).toBe(0); expect(s.writes()).toBe(0); expect(s.text()).toBe(option.draft || "");
  }
});
test("reply JXA slow clearing after Return is uncertain and preserves the result",()=>{
  const s=scene({slow:true}); expect(s.api.send(request).error).toBe("unconfirmed"); expect(s.count()).toBe(1);
});

test("reply refuses a wrong time and missing reply transcript before writing",()=>{
  for (const option of [{label:"You, hello, 14:06"},{noTranscript:true}]) {
    const s=scene(option);
    expect(s.api.send(request).ok).toBe(false);
    expect(s.writes()).toBe(0); expect(s.count()).toBe(0);
  }
});
test("every last-moment guard refuses before Return and clears only the filled field",()=>{
  for (const afterFill of ["recipient","transcript","front","id","placeholder","empty","value"]) {
    const s=scene({afterFill});
    expect(s.api.send(request).error).toBe("focus-moved");
    expect(s.count()).toBe(0); expect(s.text()).toBe("");
  }
});
test("verified field content sends once",()=>{
  const s=scene(); expect(s.api.send(request).ok).toBe(true); expect(s.count()).toBe(1);
});

test("a file is pasted ahead of its caption, for this Mac only, and leaves the clipboard",()=>{
  for (const body of ["", "synthetic reply"]) {
    const s=scene(); expect(s.api.send({...request,body,file:"/stage/a.gif"})).toEqual({ok:true});
    expect(s.count()).toBe(1); expect(s.clipboard()).toEqual({clip:"",pasted:"/stage/a.gif",hostOnly:true});
  }
});
test("a file Messages does not take is no reply, and its caption is taken back",()=>{
  const s=scene({noPaste:true}); expect(s.api.send({...request,file:"/stage/a.gif"}).error).toBe("paste-failed");
  expect(s.count()).toBe(0); expect(s.text()).toBe("");
});
test("a guard that refuses after the paste takes the file out again",()=>{
  for (const afterFill of ["recipient","transcript","front"]) {
    const s=scene({afterFill}); expect(s.api.send({...request,file:"/stage/a.gif"}).error).toBe("focus-moved");
    expect(s.count()).toBe(0); expect(s.text()).toBe("");
  }
});

test("another message of the same thread proves the reply view, a stranger's does not",()=>{
  const thread=[{text:"later words",hhmm:"14:09",picture:false}];
  expect(scene({label:"You, Reply…, later words, 14:09"}).api.send({...request,thread}).ok).toBe(true);
  for (const label of ["You, later words, 14:10","You, other words, 14:09"])
    expect(scene({label}).api.send({...request,thread}).error).toBe("reply-elsewhere");
});

test("a link is known by its page's title and site, at its own minute",()=>{
  const link={title:"The Lake Trail",hosts:["example.org"]}, ask={...request,text:"https://example.org/lake",link};
  for (const label of ["You, The Lake Trail, example.org, 14:05","You, Reply…, The Lake Trail, example.org, 2 images, 14:05","You, https://example.org/lake, 14:05",
    "You, The Lake Trail, example.org, Ava Brooks: first light, 14:05"])
    expect(scene({label}).api.send(ask)).toEqual({ok:true});
  for (const label of ["You, The Lake Trail, example.org, 14:06","You, Another Page, example.com, 14:05","You, hello, 14:05"]) {
    const s=scene({label}); expect(s.api.send(ask).error).toBe("reply-elsewhere"); expect(s.writes()).toBe(0);
  }
});
