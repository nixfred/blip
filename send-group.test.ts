import { expect, test } from "bun:test";
import { groupRequest, sendGroup, MAX_GROUP_RESPONSE } from "./send-group";
import { groupDraft, createdGroup, remapPending } from "./new-conversation";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const people = [{name:"Alice",handle:"alice@example.com"},{name:"Bob",handle:"bob@example.com"}];
const request = {recipients:people.map(p=>p.handle), text:"Synthetic fixture"};
const success = {ok:true, chat:"chat123", guid:"iMessage;+;chat123"};
test("group text counts Unicode code points and rejects lone surrogates", () => {
  const text = "🧩".repeat(4000);
  expect(groupRequest({...request, text}).text).toBe(text);
  expect(() => groupRequest({...request, text:"broken\ud800"})).toThrow();
});
test("group drafts never invent a sendable GUID", () => {
  const draft = groupDraft(people,"123-4")!;
  expect(draft.guid).toBe(""); expect(draft.handle).toBe(""); expect(draft.recipients).toEqual(people);
  expect(groupDraft([people[0]],"123")).toBeNull(); expect(groupDraft(people,"../bad")).toBeNull();
  expect(createdGroup(success)).toEqual({chat:"chat123",guid:"iMessage;+;chat123",service:"iMessage"});
  expect(createdGroup({...success,guid:"iMessage;-;alice@example.com"})).toBeNull();
  expect(createdGroup({...success,chat:"other"})).toBeNull();
  expect(remapPending([{chat:draft.chat,localId:"1"},{chat:"other",localId:"2"}],draft.chat,"chat123"))
    .toEqual([{chat:"chat123",localId:"1"},{chat:"other",localId:"2"}]);
});
test("a group that is still a draft starts nothing but its first message", () => {
  const view = readFileSync(new URL("./BlipView.qml", import.meta.url), "utf8");
  expect(view).toContain("function isLiveSendable(t) { return isSendable(t) && !NewConversation.isDraftChat(t.chat) }");
  // FaceTime sends its link to the conversation's GUID, and a draft has none yet
  expect(view.split("canStartFaceTime(root.active, root.online, root.isLiveSendable(root.active))").length).toBe(3);
  expect(view).not.toContain("canStartFaceTime(root.active, root.online, root.isSendable(root.active))");
});
test("the first message and recipients travel on bounded stdin, not argv", () => {
  const run:any=(file:string,args:string[],options:any)=>{
    expect(file.endsWith("/bin/imsg-send")).toBe(true);
    expect(args).toEqual(["--new-group-stdin","--yes"]);
    expect(JSON.parse(options.input)).toEqual(request);
    expect(options.maxBuffer).toBe(MAX_GROUP_RESPONSE);
    return {status:0,stdout:JSON.stringify(success)};
  };
  expect(sendGroup(request,run)).toEqual({...success,service:"iMessage"});
});
test("group creation honors the configured bridge directory", () => {
  const home = mkdtempSync(join(tmpdir(), "blip-group-bin-"));
  try {
    mkdirSync(join(home, ".config", "blip"), { recursive: true });
    writeFileSync(join(home, ".config", "blip", "bridge.conf"), "bin_dir=~/.local/bin\n");
    const run: any = (file: string, args: string[], options: any) => {
      expect(file).toBe(join(home, ".local", "bin", "imsg-send"));
      expect(args).toEqual(["--new-group-stdin", "--yes"]);
      expect(JSON.parse(options.input)).toEqual(request);
      return { status: 0, stdout: JSON.stringify(success) };
    };
    expect(sendGroup(request, run, home)).toEqual({ ...success, service: "iMessage" });
  } finally { rmSync(home, { recursive: true, force: true }); }
});
test("bad recipients and oversized bodies never reach the bridge", () => {
  for(const value of [null,{}, {...request,recipients:["a@example.com"]}, {...request,recipients:["a@example.com","A@example.com"]}, {...request,text:"a".repeat(4001)}])
    expect(()=>groupRequest(value)).toThrow();
});
test("ambiguous sends cannot claim failure-before-send or expose stderr", () => {
  const run:any=()=>({status:255,stderr:"private source text"});
  expect(sendGroup(request,run).uncertain).toBe(true);
  expect(JSON.stringify(sendGroup(request,run))).not.toContain("private source text");
  const failed:any=()=>({status:1,stdout:JSON.stringify({ok:false,error:"Cannot verify recipients",uncertain:false})});
  expect(sendGroup(request,failed)).toEqual({ok:false,error:"Cannot verify recipients",uncertain:false});
});
test("the shim translates a lost SSH channel to 69, including after a send", () => {
  const run: any = () => ({status:69,stderr:"private detail"});
  const result = sendGroup(request, run);
  expect(result).toMatchObject({ok:false, uncertain:true});
  expect(JSON.stringify(result)).not.toContain("private detail");
});
// Execute the exact portable JavaScript used inside JXA, with a synthetic AX
// tree. No Messages process, contacts, or conversations are involved.
const py=readFileSync(new URL("./bridge/mac/group_compose.py",import.meta.url),"utf8");
const js=py.split("UI_SCRIPT = r'''\n")[1].split("\n'''")[0];
function uiFixture(labels:string[], bodyValue="", focused=true, prepareOnly=true, afterFill?:string[]) {
  let sent = 0;
  const body:any={role:()=>"AXTextField",uiElements:()=>[],attributes:{byName:(name:string)=>({value:()=>name==="AXIdentifier"?"messageBodyField":name==="AXFocused"?focused:null})}};
  Object.defineProperty(body,"value",{get:()=>()=>bodyValue,set:(value:string)=>{bodyValue=value;if(afterFill)labels=afterFill;}});
  const field:any={role:()=>"AXTextField",attributes:{byName:()=>({value:()=>null})},popUpButtons:()=>labels.map(label=>({attributes:{byName:(name:string)=>({value:()=>name==="AXUserInputLabels"?[label]:null})}})),uiElements:()=>[]};
  const win:any={role:()=>"AXWindow",attributes:{byName:()=>({value:()=>null})},uiElements:()=>[field,body]};
  const process:any={windows:Object.assign(()=>[win],{0:win}),frontmost:()=>focused,unixId:()=>42};
  const events:any={processes:{byName:()=>process}};
  const $={CGEventCreateKeyboardEvent:(_:any,code:number,down:boolean)=>({code,down}),CGEventSetFlags:()=>{},CGEventPostToPid:(pid:number,key:any)=>{if(pid===42&&key.code===36&&key.down)sent++;}};
  const app:any={activate:()=>{},running:()=>true};
  const api=new Function("ObjC","$","Application","delay","request","console",js.replace("JSON.stringify(main());","return {matches,verifyRecipients,checkDraft,main};"))({import(){}},$,(name:string)=>name.includes("systemevents")?events:app,()=>{}, {...request,prepareOnly}, {log:()=>{}});
  return {...api, sent:()=>sent, closeWindow:()=>{process.windows=()=>[];}};
}
test("native compose refuses wrong or collapsed recipients", () => {
  expect(uiFixture(["Alice alice@example.com","Bob bob@example.com"]).main()).toEqual({ok:true,prepared:true});
  for(const labels of [["alice@example.com"],["alice@example.com","mallory@example.com"],["alice@example.com","alice@example.com"],["alice@example.com bob@example.com","bob@example.com"]])
    expect(uiFixture(labels).main().ok).toBe(false);
});
test("native labels verify exact emails and formatted phones", () => {
  const {matches}=uiFixture([]);
  expect(matches("Alice alice@example.com", "alice@example.com")).toBe(true);
  expect(matches("notalice@example.com", "alice@example.com")).toBe(false);
  expect(matches("Mobile +1 (555) 123-4567", "+15551234567")).toBe(true);
  expect(matches("Mobile +44 555 123 4567", "+15551234567")).toBe(false);
});
test("an existing native compose draft is preserved", () => {
  const ui=uiFixture(["alice@example.com","bob@example.com"],"Unsent fixture");
  expect(ui.checkDraft().ok).toBe(false); expect(ui.main().ok).toBe(false);
});
test("native send rechecks recipients and focus after filling the draft", () => {
  const good=uiFixture(request.recipients,"",true,false);
  expect(good.main()).toEqual({ok:true,submitted:true}); expect(good.sent()).toBe(1);
  const unfocused=uiFixture(request.recipients,"",false,false);
  expect(unfocused.main().ok).toBe(false); expect(unfocused.sent()).toBe(0);
  const changed=uiFixture(request.recipients,"",true,false,["alice@example.com","other@example.com"]);
  expect(changed.main()).toMatchObject({ok:false,uncertain:false}); expect(changed.sent()).toBe(0);
});
test("an inaccessible Mac window asks the user to unlock without attempting a send", () => {
  const ui=uiFixture(request.recipients,"",true,false);
  ui.closeWindow();
  expect(ui.main()).toMatchObject({ok:false,uncertain:false,error:expect.stringContaining("Unlock the Mac")});
  expect(ui.sent()).toBe(0);
});
