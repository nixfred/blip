import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { findAddresses } from "./address-find";
import { isMapLink, mapHref, mapLinks, mapQuery, mapWebUrl } from "./address-links";
import { linkify } from "./thread";

/** Every address here is a public building or invented. */
const found = (text: string) => findAddresses(text).map((a) => a.query);

describe("an address with a state and a ZIP", () => {
  test("is found on two lines, as it is usually sent, and the lines above are not part of it", () => {
    const text = "We're at\n\n418 W Juniper Hl\nEau Claire, WI 54701";
    const [address] = findAddresses(text);
    expect(address!.query).toBe("418 W Juniper Hl, Eau Claire, WI 54701");
    // the span is the text as written, line break included: that is what gets underlined
    expect(text.slice(address!.start, address!.end)).toBe("418 W Juniper Hl\nEau Claire, WI 54701");
    expect(findAddresses(text)).toHaveLength(1);
  });

  test("is found on one line, in a sentence, and in brackets", () => {
    expect(found("1265 Lombardi Ave, Green Bay, WI 54304")).toEqual(["1265 Lombardi Ave, Green Bay, WI 54304"]);
    expect(found("meet me at 350 5th Ave, New York, NY 10118 at noon")).toEqual(["350 5th Ave, New York, NY 10118"]);
    expect(found("(418 W Juniper Hl, Eau Claire, WI 54701)")).toEqual(["418 W Juniper Hl, Eau Claire, WI 54701"]);
    expect(found("Address:418 W Juniper Hl, Eau Claire, WI 54701")).toEqual(["418 W Juniper Hl, Eau Claire, WI 54701"]);
  });

  test("may be typed without capitals or commas: the state and ZIP carry it", () => {
    expect(found("its 418 w juniper hl eau claire WI 54701")).toEqual(["418 w juniper hl eau claire WI 54701"]);
    expect(found("123 MAIN ST\nMADISON, WI 53703")).toEqual(["123 MAIN ST, MADISON, WI 53703"]);
    expect(found("123 Main St. Madison, WI 53703")).toEqual(["123 Main St. Madison, WI 53703"]);
  });

  test("starts at the house number, not at a number earlier in the sentence or on the line above", () => {
    expect(found("come at 5 to 418 w juniper hl eau claire WI 54701")).toEqual(["418 w juniper hl eau claire WI 54701"]);
    expect(found("Table for 6 Friday\n1265 Lombardi Ave\nGreen Bay, WI 54304")).toEqual(["1265 Lombardi Ave, Green Bay, WI 54304"]);
    expect(found("party of 8 friday 1265 Lombardi Ave Green Bay WI 54304")).toEqual(["1265 Lombardi Ave Green Bay WI 54304"]);
    expect(found("Jamie Rivera\n742 Evergreen Ter\nSpringfield, OR 97477\nsee you then")).toEqual(["742 Evergreen Ter, Springfield, OR 97477"]);
  });

  test("two addresses on two lines are two, though the first ends in a word a number may follow", () => {
    // "Rd 1265" would be a numbered road; a line that starts with a number starts an address
    expect(found("12 Oak Rd\n1265 Lombardi Ave\nGreen Bay, WI 54304")).toEqual(["12 Oak Rd", "1265 Lombardi Ave, Green Bay, WI 54304"]);
  });

  test("is not read out of a sentence that ends in a city, state and ZIP", () => {
    // the words that stop it: no address holds "and", "in" or "at"
    for (const text of [
      "we got 2 dogs and a cat in Madison, WI 53703", "I have 3 kids in Madison, WI 53703", "Party of 8 at Lambeau Field, Green Bay, WI 54304",
      "20 of us are from Duluth, MN 55802",
    ]) expect(found(text)).toEqual([]);
  });

  test("keeps a numbered road, a unit and a ZIP on a line of its own", () => {
    expect(found("450 Highway 54, Black Creek, WI 54106")).toEqual(["450 Highway 54, Black Creek, WI 54106"]);
    expect(found("W7090 County Road 12, Shiocton, WI 54170")).toEqual(["W7090 County Road 12, Shiocton, WI 54170"]);
    expect(found("123 Main St\nApt 4\nMadison, WI\n53703")).toEqual(["123 Main St, Apt 4, Madison, WI, 53703"]);
    expect(found("9 Court St #2B, Brooklyn, NY 11201-1234")).toEqual(["9 Court St #2B, Brooklyn, NY 11201-1234"]);
  });

  test("takes the house numbers people have", () => {
    expect(found("N56W13456 Silver Spring Dr, Menomonee Falls, WI 53051")).toEqual(["N56W13456 Silver Spring Dr, Menomonee Falls, WI 53051"]);
    expect(found("N56 W13456 Silver Spring Dr\nMenomonee Falls, WI 53051")).toEqual(["N56 W13456 Silver Spring Dr, Menomonee Falls, WI 53051"]);
    expect(found("37-10 30th Ave, Astoria, NY 11103")).toEqual(["37-10 30th Ave, Astoria, NY 11103"]);
    expect(found("221B Baker St, Springfield, IL 62701")).toEqual(["221B Baker St, Springfield, IL 62701"]);
    expect(found("418 1/2 Juniper St, Eau Claire, WI 54701")).toEqual(["418 1/2 Juniper St, Eau Claire, WI 54701"]);
  });

  test("a street with no street word, a state spelled out, a country, and Canada", () => {
    expect(found("1 Infinite Loop, Cupertino, CA 95014")).toEqual(["1 Infinite Loop, Cupertino, CA 95014"]);
    expect(found("500 Avenue of the Americas, New York, NY 10011")).toEqual(["500 Avenue of the Americas, New York, NY 10011"]);
    expect(found("120 Broadway, NY 10271")).toEqual(["120 Broadway, NY 10271"]);
    expect(found("500 W Washington Ave, Madison, Wisconsin 53703")).toEqual(["500 W Washington Ave, Madison, Wisconsin 53703"]);
    expect(found("4 Elm St, Charleston, West Virginia 25301")).toEqual(["4 Elm St, Charleston, West Virginia 25301"]);
    expect(found("123 Main St, New York, NY 10001, USA")).toEqual(["123 Main St, New York, NY 10001, USA"]);
    expect(found("123 Main St, Toronto, ON M5V 2T6")).toEqual(["123 Main St, Toronto, ON M5V 2T6"]);
    expect(found("123 Main St, Toronto, ON M5V2T6, Canada")).toEqual(["123 Main St, Toronto, ON M5V2T6, Canada"]);
  });

  test("a city or street named for a state does not end the address early", () => {
    expect(found("1600 Pennsylvania Ave NW, Washington, DC 20500")).toEqual(["1600 Pennsylvania Ave NW, Washington, DC 20500"]);
    expect(found("1234 Indiana Ave, Chicago, IL 60616")).toEqual(["1234 Indiana Ave, Chicago, IL 60616"]);
    expect(found("12 Pine Ridge CT, Madison, WI 53703")).toEqual(["12 Pine Ridge CT, Madison, WI 53703"]);
  });
});

describe("an address with a state and no ZIP", () => {
  test("is found when it is written as an address: capitals, and a comma or a line before the city", () => {
    expect(found("12 Harbor Rd, Duluth, MN")).toEqual(["12 Harbor Rd, Duluth, MN"]);
    expect(found("418 W Juniper Hl\nEau Claire, WI")).toEqual(["418 W Juniper Hl, Eau Claire, WI"]);
    expect(found("W7090 County Road A, Shiocton, WI")).toEqual(["W7090 County Road A, Shiocton, WI"]);
    expect(found("1600 Pennsylvania Ave NW, Washington, DC")).toEqual(["1600 Pennsylvania Ave NW, Washington, DC"]);
    expect(found("12 Pine Ridge CT, Madison, WI")).toEqual(["12 Pine Ridge CT, Madison, WI"]);
    expect(found("9 Fond du Lac Ave, Milwaukee, Wisconsin")).toEqual(["9 Fond du Lac Ave, Milwaukee, Wisconsin"]);
  });

  test("a street word stands in for the comma, and a state that is also a word needs one", () => {
    expect(found("418 W Juniper Hl Eau Claire, WI")).toEqual(["418 W Juniper Hl Eau Claire, WI"]);
    expect(found("123 Main St, Tulsa, OK")).toEqual(["123 Main St, Tulsa, OK"]);
    expect(found("123 Main St, Portland, OR")).toEqual(["123 Main St, Portland, OR"]);
    expect(found("We need 12 Eggs, Milk, OK?")).toEqual([]);
    expect(found("8 People, 2 Cars, OK")).toEqual([]);
    expect(found("100 Dollars To Mom, OK")).toEqual([]);
  });

  test("is not found in a sentence that only has its shape", () => {
    for (const text of [
      "I have 3 kids in Madison, WI", "Dec 16, 2026, Green Bay, WI", "December 16 2026 Green Bay, WI", "25 Minutes Away, Madison, WI",
      "we got 2 dogs and a cat in Madison, WI", "Room 12, OK", "5 minutes away, or 10 if you walk", "3 of us, me included, HI",
      // every part of the shape but the capitals an address is written with
      "bring 2 chairs, maybe more, MN", "ordered 3 large pizzas, extra cheese, CA style", "418 w juniper hl, eau claire, WI",
    ]) expect(found(text)).toEqual([]);
  });
});

describe("a street with no city", () => {
  test("is found by its street word, after a name in capitals", () => {
    expect(found("88 Alder Ct")).toEqual(["88 Alder Ct"]);
    expect(found("address is 2200 N Oak Street")).toEqual(["2200 N Oak Street"]);
    expect(found("123 St Paul Ave")).toEqual(["123 St Paul Ave"]);
    expect(found("9 Court St")).toEqual(["9 Court St"]);
    expect(found("350 5th Ave")).toEqual(["350 5th Ave"]);
    expect(found("12 Mile Rd")).toEqual(["12 Mile Rd"]);
    expect(found("MEET AT 123 MAIN ST")).toEqual(["123 MAIN ST"]);
  });

  test("ends at the street word, a direction or a unit, and leaves the sentence's full stop out", () => {
    const text = "I'm at 88 Alder Ct. Come by";
    const [address] = findAddresses(text);
    expect(text.slice(address!.start, address!.end)).toBe("88 Alder Ct");
    expect(found("100 Park Ave South")).toEqual(["100 Park Ave South"]);
    expect(found("9 Court St NW at 5")).toEqual(["9 Court St NW"]);
    expect(found("9 Court St Apt 2B")).toEqual(["9 Court St Apt 2B"]);
    expect(found("9 Court St, #2B")).toEqual(["9 Court St, #2B"]);
    expect(found("9 Court St, Suite 200 tomorrow")).toEqual(["9 Court St, Suite 200"]);
  });

  test("is not found where the street word is an ordinary word", () => {
    for (const text of [
      "4 Wheel Drive", "1 TB Hard Drive, new", "it's a 20 Minute Drive", "2 Lane Road ahead", "Got 2 New Trail Cams", "Visit 3 Old St Louis sites",
      "At 5 See Dr Jones", "500 GB hard drive", "a 5 minute drive", "Order 66 Main Course", "Top 10 Places To Eat", "the 3 best ways", "2 for 1 at the bar",
      "5 star place", "3 Dr appointments", "1 St", "No 1 Way",
    ]) expect(found(text)).toEqual([]);
  });
});

describe("what is never an address", () => {
  test("numbers that are something else", () => {
    for (const text of [
      "See you at 5 PM", "I'll be there in 10 minutes", "Flight UA 123 to LA at 5", "call me at 920 555 0100", "Your code is 482913",
      "$20 Main St", "#12 Main St", "5:30 Main St", "1,200 Oak St", "v2.9.0 is out", "ok 5 stars", "My zip is 54115", "I got 3 offers in 30000 range",
      "Send 20 bucks to me in WI 54115", "", "no numbers here at all", "https://example.com/123/Main/St",
    ]) expect(found(text)).toEqual([]);
  });

  test("anything that is not text, and a message too long to be worth reading for one", () => {
    expect(findAddresses(null)).toEqual([]);
    expect(findAddresses(undefined)).toEqual([]);
    expect(findAddresses(418)).toEqual([]);
    expect(findAddresses("88 Alder Ct " + "x".repeat(20000))).toEqual([]);
  });

  test("a blank line, a sentence's end or a colon in the middle", () => {
    // the street is still a street; the city past the blank line is not joined to it
    expect(found("418 W Juniper Hl\n\nEau Claire, WI 54701")).toEqual(["418 W Juniper Hl"]);
    expect(found("418 W Juniper\n\nEau Claire, WI 54701")).toEqual([]);
    expect(found("I owe you 20 bucks. Madison, WI 53703 is the zip")).toEqual([]);
    expect(found("12 things: Madison, WI 53703")).toEqual([]);
  });
});

describe("several addresses", () => {
  test("come back in order, none inside another", () => {
    const text = "from 88 Alder Ct to 1265 Lombardi Ave, Green Bay, WI 54304, then 12 Harbor Rd, Duluth, MN";
    const spans = findAddresses(text);
    expect(spans.map((a) => a.query)).toEqual(["88 Alder Ct", "1265 Lombardi Ave, Green Bay, WI 54304", "12 Harbor Rd, Duluth, MN"]);
    for (let i = 1; i < spans.length; i++) expect(spans[i]!.start).toBeGreaterThanOrEqual(spans[i - 1]!.end);
  });

  test("whatever the text, a span is inside it, in order, and its query is one short line a link can carry", () => {
    const parts = [
      "418", "W", "Juniper", "Hl", "Eau", "Claire", "WI", "54701", "OK", "IN", "St", "Ave", "Drive", "5", "12", "N56", "W13456", "at", "to", "and",
      ",", ".", "\n", "\n\n", ":", "#4", "Apt", "Highway", "of", "the", "New", "York", "Washington", "M5V", "2T6", "USA", "$", "'", "<b>", "&", "é", "😀", "1/2",
    ];
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let run = 0; run < 3000; run++) {
      let text = "";
      for (let n = next(14) + 1; n > 0; n--) text += parts[next(parts.length)] + (next(4) === 0 ? "" : " ");
      let last = 0;
      for (const span of findAddresses(text)) {
        expect(span.start).toBeGreaterThanOrEqual(last);
        expect(span.end).toBeGreaterThan(span.start);
        expect(span.end).toBeLessThanOrEqual(text.length);
        expect(/^\d|^[NSEW]\d/.test(text.slice(span.start))).toBe(true);
        expect(span.query).not.toMatch(/[\n\r\t]/);
        expect(span.query.length).toBeLessThanOrEqual(200);
        expect(mapQuery(mapHref(span.query))).toBe(span.query);
        last = span.end;
      }
    }
  });
});

describe("the map link", () => {
  test("holds the address, with its commas as they are, and gives the address back", () => {
    const href = mapHref("10000 W O'Hare Ave (rear), Chicago, IL 60666");
    // KDE's handlers encode an encoded comma a second time, so a comma, a slash and an apostrophe go as they are
    expect(href).toBe("geo:0,0?q=10000%20W%20O'Hare%20Ave%20(rear),%20Chicago,%20IL%2060666");
    expect(href).not.toMatch(/[&<>" #%](?![0-9A-F]{2})/);
    expect(mapHref("9 Court St, #2B")).toBe("geo:0,0?q=9%20Court%20St,%20%232B");
    expect(mapHref("418 1/2 Juniper St")).toBe("geo:0,0?q=418%201/2%20Juniper%20St");
    expect(mapQuery(mapHref("9 Court St, #2B"))).toBe("9 Court St, #2B");
    expect(mapQuery(href)).toBe("10000 W O'Hare Ave (rear), Chicago, IL 60666");
    expect(isMapLink(href)).toBe(true);
    expect(mapQuery(mapHref("9 Fond du Lac Ave, Montréal, QC"))).toBe("9 Fond du Lac Ave, Montréal, QC");
  });

  test("is made only for something a map can be asked", () => {
    expect(mapHref("")).toBe("");
    expect(mapHref("   ")).toBe("");
    expect(mapHref("88 Alder Ct\nrm -rf")).toBe("");
    expect(mapHref("x".repeat(201))).toBe("");
    expect(mapHref(null)).toBe("");
    expect(mapHref(88)).toBe("");
  });

  test("is only a link this file made: any other geo: link, and every other scheme, is refused", () => {
    for (const href of [
      "geo:44.5,-88.0", "geo:44.5,-88.0?q=88%20Alder%20Ct", "geo:0,0?q=", "geo:0,0?q=88 Alder Ct", "geo:0,0?q=88%20Alder%20Ct&z=3",
      "geo:0,0?q=88%20Alder%20Ct#x", "geo:0,0?q=88%2C%20Alder", "geo:0,0?q=88%2f2", "geo:0,0?q=88%27", "geo:0,0?q=a%3Db&c", "geo:0,0?q=a+b", "geo:0,0?q=%E0%A4%A", "geo:0,0?q=%0A", "GEO:0,0?q=88%20Alder%20Ct",
      "geo:0,0?q=88%20Alder%20Ct%20", "https://example.com/?q=geo:0,0", "file:///etc/passwd", "javascript:alert(1)", "", null, undefined, 5,
    ]) {
      expect(mapQuery(href)).toBe("");
      expect(isMapLink(href)).toBe(false);
      expect(mapWebUrl(href)).toBe("");
    }
  });

  test("has a web page to fall back on, for a desktop with no map set up", () => {
    expect(mapWebUrl(mapHref("88 Alder Ct, Duluth, MN"))).toBe("https://www.openstreetmap.org/search?query=88%20Alder%20Ct%2C%20Duluth%2C%20MN");
    expect(mapWebUrl(mapHref("10 O'Hare Way #2"))).toBe("https://www.openstreetmap.org/search?query=10%20O%27Hare%20Way%20%232");
  });
});

describe("linkify anchors an address beside the URLs", () => {
  test("the address is one link across its line break, and the words around it are not", () => {
    expect(linkify("We're at\n\n418 W Juniper Hl\nEau Claire, WI 54701")).toBe(
      "We&#39;re at<br><br>" +
      '<a href="geo:0,0?q=418%20W%20Juniper%20Hl,%20Eau%20Claire,%20WI%2054701">418 W Juniper Hl<br>Eau Claire, WI 54701</a>');
  });

  test("a URL and an address in one message are both links, in order", () => {
    expect(linkify("see https://example.com then 88 Alder Ct ok")).toBe(
      'see <a href="https://example.com">https://example.com</a> then <a href="geo:0,0?q=88%20Alder%20Ct">88 Alder Ct</a> ok');
    expect(linkify("88 Alder Ct, see example.com")).toBe(
      '<a href="geo:0,0?q=88%20Alder%20Ct">88 Alder Ct</a>, see <a href="https://example.com">example.com</a>');
  });

  test("a URL keeps its own text: a number that ends one does not start an address", () => {
    // An address cannot hold a URL today (none of its words has a dot or a colon), so linkify's
    // "the URL wins" is a guard for the day either pattern changes, not a case that can be built.
    const html = linkify("go to https://example.com/418 W Juniper Hl, Eau Claire, WI 54701");
    expect(html).toContain('<a href="https://example.com/418">https://example.com/418</a>');
    expect((html.match(/<a /g) ?? []).length).toBe(1);
  });

  test("what the sender typed is escaped, in the address as around it", () => {
    expect(linkify("<img src=x> 10000 W O'Hare Ave, Chicago, IL 60666 <b>")).toBe(
      "&lt;img src=x&gt; " +
      '<a href="geo:0,0?q=10000%20W%20O&#39;Hare%20Ave,%20Chicago,%20IL%2060666">10000 W O&#39;Hare Ave, Chicago, IL 60666</a>' +
      " &lt;b&gt;");
  });

  test("nothing a sender types survives as a tag or ends an attribute, whatever is around the address", () => {
    const parts = ["418 W Juniper Hl, Eau Claire, WI 54701", "88 Alder Ct", "https://example.com/a", "<script>", "\"", "'", "&", "<a href=\"x\">", ">", "\n", "ok", "O'Hare", "9 Court St"];
    let seed = 11;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let run = 0; run < 2000; run++) {
      let text = "";
      for (let n = next(8) + 1; n > 0; n--) text += parts[next(parts.length)] + (next(3) === 0 ? "" : " ");
      const html = linkify(text);
      const rest = html.replace(/<a href="[^"<>]*">/g, "").replace(/<\/a>|<br>/g, "");
      expect(rest).not.toMatch(/[<>"']/);
    }
  });

  test("a message with no link keeps the plain path, and the bubble's map links are the ones linkify made", () => {
    expect(linkify("See you at 5 PM")).toBe("");
    const html = linkify("88 Alder Ct or 12 Harbor Rd, Duluth, MN, or https://example.com, or 88 Alder Ct again");
    expect(mapLinks(html)).toEqual(["geo:0,0?q=88%20Alder%20Ct", "geo:0,0?q=12%20Harbor%20Rd,%20Duluth,%20MN"]);
    // the markup escapes an apostrophe; the link the view is handed, and opens, has it back
    expect(mapLinks(linkify("10000 W O'Hare Ave, Chicago, IL 60666"))).toEqual(["geo:0,0?q=10000%20W%20O'Hare%20Ave,%20Chicago,%20IL%2060666"]);
    expect(mapLinks('<a href="geo:44.5,-88.0">x</a>')).toEqual([]);
    expect(mapLinks("")).toEqual([]);
    expect(mapLinks(null)).toEqual([]);
  });
});

describe("the QML module", () => {
  test("answers as this file does", async () => {
    const built = await import("./AddressLinks.mjs");
    const href = mapHref("10000 W O'Hare Ave, Chicago, IL 60666");
    expect(built.mapHref("10000 W O'Hare Ave, Chicago, IL 60666")).toBe(href);
    expect(built.mapQuery(href)).toBe(mapQuery(href));
    expect(built.mapWebUrl(href)).toBe(mapWebUrl(href));
    expect(built.isMapLink(href)).toBe(true);
    expect(built.isMapLink("geo:44.5,-88.0")).toBe(false);
    expect(built.mapQuery("geo:0,0?q=%E0%A4%A")).toBe("");
    expect(built.mapLinks(linkify("88 Alder Ct"))).toEqual(mapLinks(linkify("88 Alder Ct")));
  });

  test("holds nothing QML's JavaScript engine refuses, and so not the finder", () => {
    // One Unicode property escape or one `catch` with no binding and the module does not load,
    // and neither does the view that imports it. The finder needs the first, so it stays out.
    const built = readFileSync(new URL("./AddressLinks.mjs", import.meta.url), "utf8");
    expect(built).not.toContain("\\p{");
    expect(built).not.toMatch(/catch\s*\{/);
    expect(built).not.toContain("findAddresses");
    const link = readFileSync(new URL("./address-links.ts", import.meta.url), "utf8");
    expect(link).not.toMatch(/^import /m);
  });
});
