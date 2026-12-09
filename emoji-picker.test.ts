import {test,expect} from "bun:test";
import {searchReactionEmoji,validReactionEmoji,stepGrid,GRID_ABOVE,GRID_BELOW} from "./emoji-picker";
test("search names, categories and exact multi-codepoint sequences",()=>{
 expect(searchReactionEmoji("rocket").map(x=>x.emoji)).toContain("🚀");
 expect(searchReactionEmoji("rocket","Food & Drink")).toEqual([]);
 expect(searchReactionEmoji("👩🏽‍🚀")[0]!.emoji).toBe("👩🏽‍🚀");
 for(const x of ["hello","a; rm -rf", "", "🚀hello"]) expect(validReactionEmoji(x)).toBe(false);
});
test("Up and Down in a grid of emoji: the cell above or below, the last cell over a short last row, and out at the ends",()=>{
 // 16 cells, 7 wide: rows 0..6, 7..13, 14..15
 expect(stepGrid(0,1,16,7)).toBe(7);
 expect(stepGrid(7,-1,16,7)).toBe(0);
 expect(stepGrid(13,-1,16,7)).toBe(6);
 expect(stepGrid(7,1,16,7)).toBe(14);
 expect(stepGrid(8,1,16,7)).toBe(15);
 // no cell under these: the last one, so the short row is reached from every column
 for(const i of [9,10,11,12,13]) expect(stepGrid(i,1,16,7)).toBe(15);
 expect(stepGrid(15,-1,16,7)).toBe(8);
 // out of the grid: above the top row, below the last
 for(let i=0;i<7;i++) expect(stepGrid(i,-1,16,7)).toBe(GRID_ABOVE);
 expect(stepGrid(14,1,16,7)).toBe(GRID_BELOW);
 expect(stepGrid(15,1,16,7)).toBe(GRID_BELOW);
 // a full last row has nothing short about it
 expect(stepGrid(6,1,14,7)).toBe(13);
 expect(stepGrid(13,1,14,7)).toBe(GRID_BELOW);
 // one row, one cell
 expect(stepGrid(2,1,5,7)).toBe(GRID_BELOW);
 expect(stepGrid(0,1,1,7)).toBe(GRID_BELOW);
 expect(stepGrid(0,-1,1,7)).toBe(GRID_ABOVE);
 // none marked yet: Down is the first cell, Up is out
 expect(stepGrid(-1,1,16,7)).toBe(0);
 expect(stepGrid(-1,-1,16,7)).toBe(GRID_ABOVE);
 expect(stepGrid(99,1,16,7)).toBe(0);
 // nothing to step in
 expect(stepGrid(0,1,0,7)).toBe(GRID_BELOW);
 expect(stepGrid(0,-1,0,7)).toBe(GRID_ABOVE);
 expect(stepGrid(0,1,5,0)).toBe(GRID_BELOW);
 // every step from every cell stays inside the grid or says it left
 for(let n=1;n<=30;n++) for(let i=0;i<n;i++) for(const dy of [1,-1]){
  const to=stepGrid(i,dy,n,7);
  expect(to===GRID_ABOVE||to===GRID_BELOW||(to>=0&&to<n)).toBe(true);
  if(to>=0) expect(dy>0?to>i:to<i).toBe(true);
 }
});
