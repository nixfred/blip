import { test, expect } from "bun:test";
import { mkdtempSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { extractSmsBody, parseDraftFrame, canPrefillDraft } from "./sms-draft";
import { draftEndpoint, draftSocketPath, deliverSmsDraft } from "./sms-draft-socket";
import { parseSmsLink } from "./sms-link";

test("the supplied ?&body= shape, UTF-8, literal plus, QR and newline", () => {
  const n = "sms:+15551234567";
  const url = n + "?&body=What%20can%20you%20do%20for%20me%20over%20text%3F";
  expect(parseSmsLink(url, "1")).toEqual({ok:true, handle:"+15551234567",digits:"15551234567"});
  expect(extractSmsBody(url)).toBe("What can you do for me over text?");
  expect(extractSmsBody(n + "?body=%F0%9F%91%8B+A%0D%0AB")).toBe("👋+A\nB");
  expect(extractSmsBody("SMSTO:+15551234567:hello%20there")).toBe("hello there");
  expect(extractSmsBody("sms:/open?addresses=+15551234567&body=a%26b")).toBe("a&b");
  expect(extractSmsBody(n + ";body=abc")).toBe("abc");
});

test("duplicates, malformed, oversized or command-like bodies are not drafts", () => {
  for (const body of ["", " ", "%ZZ", "%00", "%1e", "%2Fattach%20%2Ftmp%2Ffile", "a&body=b", "x".repeat(2049)])
    expect(extractSmsBody("sms:+15551234567?body="+body)).toBeNull();
});

test("URI normalization and duplicate fields agree with recipient parsing", () => {
  const n = "sms:+15551234567";
  expect(extractSmsBody("  " + n + "?body=hello%23world#fragment  ")).toBe("hello#world");
  expect(parseSmsLink("  " + n + "#fragment  ", "1")).toEqual({ok:true, handle:"+15551234567",digits:"15551234567"});
  expect(extractSmsBody(n + "#?body=not-a-draft")).toBeNull();
  expect(extractSmsBody(n + ";body=a;body=b")).toBeNull();
  expect(extractSmsBody(n + "?body=a;BODY=b")).toBeNull();
  expect(extractSmsBody(n + "?body=a%3Bbody%3Db")).toBe("a;body=b");
  expect(extractSmsBody("smsto:+15551234567:a%23b#fragment")).toBe("a#b");
  expect(parseSmsLink("sms:/open?addresses=+15551234567;addresses=+15557654321&body=a", "1")).toEqual({ok:false,reason:"not-a-number"});
  for (const cp of [0x202a,0x202b,0x202c,0x202d,0x202e,0x2066,0x2067,0x2068,0x2069]) {
    const body = "hello" + String.fromCharCode(cp) + "world";
    expect(extractSmsBody(n + "?body=" + encodeURIComponent(body))).toBeNull();
    expect(parseDraftFrame(JSON.stringify({digits:"15551234567",body}))).toBeNull();
  }
});

test("socket input is independently validated, draft replacement is refused", () => {
  expect(parseDraftFrame(JSON.stringify({digits:"15551234567",body:"hello\nworld"}))).toEqual({digits:"15551234567",body:"hello\nworld"});
  for (const d of [{digits:"a@b",body:"hello"},{digits:"15551234567",body:"/attach /tmp/file"},{digits:"15551234567",body:" "}, {digits:"15551234567",body:"x".repeat(8193)}])
    expect(parseDraftFrame(JSON.stringify(d))).toBeNull();
  expect(parseDraftFrame("{")).toBeNull();
  expect(canPrefillDraft("",0,false)).toBe(true);
  expect(canPrefillDraft("keep me",0,false)).toBe(false);
  expect(canPrefillDraft("",1,false)).toBe(false);
  expect(canPrefillDraft("",0,true)).toBe(false);
});

test("real private socket delivers one JSON frame with no extra argv", async () => {
  const dir=mkdtempSync(join(tmpdir(),"blip-draft-test-"));
  chmodSync(dir,0o700);
  const env={XDG_RUNTIME_DIR:dir,WAYLAND_DISPLAY:"synthetic"};
  const path=join(dir,"blip-sms-draft-"+createHash("md5").update("synthetic").digest("hex").slice(0,16)+".sock");
  expect(draftEndpoint(env as any)).toBe(path);
  expect(draftEndpoint({ ...env, WAYLAND_DISPLAY: "" } as any)).toBeNull();
  expect(draftEndpoint({ ...env, XDG_RUNTIME_DIR: "." } as any)).toBeNull();
  expect(draftSocketPath(env as any)).toBeNull();
  let seen="";
  const server=createServer(s=>{
    s.on("data",data=>{
      seen+=data.toString();
      if(seen.endsWith("\n")) s.end("shown\n");
    });
  });
  try {
    await new Promise<void>(resolve=>server.listen(path,resolve));
    expect(draftSocketPath(env as any)).toBe(path);
    const d={digits:"15551234567",body:"hello\n🌊"};
    expect(await deliverSmsDraft(path,d)).toBe("shown");
    expect(seen).toBe(JSON.stringify(d)+"\n");
    chmodSync(dir,0o755);
    expect(draftEndpoint(env as any)).toBeNull();
    expect(draftSocketPath(env as any)).toBeNull();
  } finally {
    server.close();
    rmSync(dir,{recursive:true,force:true});
  }
  expect(await deliverSmsDraft(path,{digits:"15551234567",body:"hello"})).toBe("unavailable");
});

test("an acknowledgement lost after connection is uncertain, not retryable", async () => {
  const dir=mkdtempSync(join(tmpdir(),"blip-draft-lost-"));
  const path=join(dir,"test.sock");
  let calls=0;
  const server=createServer(s=>{
    calls++;
    s.on("data",()=>s.destroy());
  });
  try {
    await new Promise<void>(resolve=>server.listen(path,resolve));
    expect(await deliverSmsDraft(path,{digits:"15551234567",body:"one"})).toBe("uncertain");
    expect(calls).toBe(1);
  } finally {
    server.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
