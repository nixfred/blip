import { expect, test } from "bun:test";
import { placeQuery, placesFrom, regionOf, searchUrl } from "./place-search";

const reply = (...properties: object[]) => JSON.stringify({ type: "FeatureCollection", features: properties.map((p) => ({ type: "Feature", properties: p })) });

test("only a few words are asked about, never a link", () => {
  expect(placeQuery("  Lambeau   F ")).toBe("Lambeau F");
  for (const no of ["", "La", "https://meet.example.com/abc", "www.example.com", "ava@example.com", "x".repeat(121), null]) expect(placeQuery(no)).toBe("");
});

test("the search starts from the time zone's city, in whole degrees", () => {
  const table = "# comment\nIN\t+2232+08822\tAsia/Kolkata\nUS\t+415100-0873900\tAmerica/Chicago\tCentral\nEC\t-0054-08936\tPacific/Galapagos\n";
  expect(regionOf("America/Chicago", table)).toEqual({ country: "US", lat: 42, lon: -88 });
  expect(regionOf("Asia/Kolkata", table)).toEqual({ country: "IN", lat: 23, lon: 88 });
  expect(regionOf("Pacific/Galapagos", table)).toEqual({ country: "EC", lat: -1, lon: -90 });
  expect(regionOf("UTC", table)).toBeNull();
  expect(searchUrl("a&b c", { country: "US", lat: 42, lon: -88 })).toBe("https://photon.komoot.io/api?q=a%26b%20c&limit=8&lang=en&lat=42&lon=-88&zoom=5");
  expect(searchUrl("a", null)).not.toContain("lat");
});

test("a place is its name and its address, and its country only from elsewhere", () => {
  const field = { name: "Lambeau Field", housenumber: "1265", street: "Lombardi Avenue", city: "Green Bay", state: "Wisconsin", postcode: "54304", country: "United States", countrycode: "US" };
  expect(placesFrom(reply(field, field), "US")).toEqual([{ name: "Lambeau Field", detail: "1265 Lombardi Avenue, Green Bay, Wisconsin 54304",
    value: "Lambeau Field, 1265 Lombardi Avenue, Green Bay, Wisconsin 54304" }]);
  expect(placesFrom(reply(field), "DE")[0]!.detail).toEndWith("54304, United States");
  expect(placesFrom(reply({ housenumber: "1", street: "Other St", city: "Troy" }, { name: "Troy", city: "Troy", state: "New York" }, { osm_id: 4 }), "").map((p) => p.value))
    .toEqual(["1 Other St, Troy", "Troy, New York"]);
  expect(placesFrom(reply({ name: "a\nb\u202ec" }), "")[0]!.name).toBe("a b c");
  expect(placesFrom(reply(...Array.from({ length: 9 }, (_, n) => ({ name: "Rink " + n }))), "").length).toBe(5);
  for (const junk of ["", "<html>", "{}", '{"features":3}', '{"features":[null,{}]}']) expect(placesFrom(junk, "US")).toEqual([]);
});
