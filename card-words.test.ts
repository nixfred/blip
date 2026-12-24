import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cutLink, decorate } from "./thread";
import { distinctUrls } from "./message-actions";

const POST = "https://x.com/avabrooks/status/2134000000000000001";

describe("the words beside a link's card", () => {
  test("a link that ends or starts the message goes", () => {
    expect(cutLink(`This is neat ${POST}?a=1`)).toEqual({ text: "This is neat", html: "This is neat" });
    expect(cutLink(`${POST}\nlook`)).toEqual({ text: "look", html: "look" });
  });
  test("a link the sentence needs stays, short, and still opens the whole address", () => {
    const cut = cutLink(`Is ${POST}?a=1&b=2 real?`)!;
    expect(cut.text).toBe("Is x.com/avabrooks real?");
    expect(cut.html).toBe(`Is <a href="${POST}?a=1&amp;b=2">x.com/avabrooks</a> real?`);
    expect(cutLink("Try www.example.com/a-very-long-first-part-of-a-path/x now")!.text).toBe("Try example.com now");
  });
  test("what is left stays markup, escaped: a rich bubble told to be plain shows its source", () => {
    expect(cutLink(`a <b> & c\nd ${POST}`)!.html).toBe("a &lt;b&gt; &amp; c<br>d");
  });
  test("a message that is the link, has none or has several is left alone", () => {
    for (const t of [POST, ` ${POST} `, "no link", `${POST} and https://example.com/`]) expect(cutLink(t)).toBeNull();
  });
  test("a $ in an address is not a pattern", () => {
    expect(cutLink("see https://example.com/$&x ok")!.html).toContain(">example.com/$&amp;x</a>");
  });
  test("a repeated URL stays intact and a domain inside an email is never cut", () => {
    expect(cutLink("See mail@example.com and example.com")?.text).toBe("See mail@example.com and");
    expect(cutLink(POST + " and " + POST)).toBeNull();
    expect(distinctUrls("www.example.com, mail@example.com and https://www.example.com")).toEqual(["https://www.example.com"]);
  });
  test("a bubble carries it only when there is something to cut", () => {
    const row = { chat: "c", from_me: true, ts: "2026-12-20T10:00:00Z", handle: "", name: "", guid: "g" };
    expect(decorate([{ ...row, text: `neat ${POST}` } as never], "2026-12-20")[0]!.cut).toEqual({ text: "neat", html: "neat" });
    expect("cut" in decorate([{ ...row, text: "neat" } as never], "2026-12-20")[0]!).toBe(false);
  });
});

test("a card is under the words, has the tail, and only what is drawn is shortened", () => {
  const view = readFileSync(new URL("./BlipView.qml", import.meta.url), "utf8");
  expect(view.indexOf("id: textBubbleRow")).toBeGreaterThan(0);
  expect(view.indexOf("id: textBubbleRow")).toBeLessThan(view.indexOf("id: linkRow"));
  expect(view).toContain("words: linkRow.visible && modelData.cut ? modelData.cut : modelData");
  // copying, the menu and replies read the message itself
  expect(view.match(/words\.(text|html)/g)!.length).toBe(6);
});
