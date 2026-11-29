import test from "node:test";
import assert from "node:assert/strict";
import {
  cowsay,
  cowthink,
  DEFAULT_THINK_COW,
  wrapFortune,
} from "../web/cowsay.js";

test("single and multiline bubbles have matching borders", () => {
  assert.match(cowsay("Moo."), /< Moo\. >/);
  const lines = cowsay("A little wisdom for a little cow.", 15).split("\n");
  assert.match(lines[1], /^\/ .*\\$/);
  assert.match(lines[3], /^\\ .*\/$/);
  assert.equal(lines[1].length, lines[2].length);
  assert.ok(cowsay("Moo").includes("(oo)"));
});
test("wraps long words and retains paragraph breaks", () => {
  assert.deepEqual(wrapFortune("abcdefghijkl\n\nmoo", 5), [
    "abcde",
    "fghij",
    "kl",
    "",
    "moo",
  ]);
  for (const line of wrapFortune("a 😀😀😀😀😀😀 text", 5))
    assert.ok(Array.from(line).length <= 5);
});
test("preserves accented fortune text", () => {
  const localized = "À vaca é sábia; amanhã dirá: î, ó, ü, ñ.";
  assert.ok(cowsay(localized).includes(localized));
});
test("renders selected cow artwork", () => {
  const dragon = "  \\\n   \\ dragon";
  const rendered = cowsay("Roar.", 44, dragon);
  assert.ok(rendered.endsWith(dragon));
  assert.ok(!rendered.includes("(oo)"));
});
test("strips terminal controls without treating content as markup", () => {
  assert.ok(cowsay("<script>alert(1)</script>\u0007").includes("<script>"));
  assert.ok(!cowsay("hi\u0007").includes("\u0007"));
});
test("cowthink draws parentheses on single and multiline bubbles", () => {
  const single = cowthink("Moo.", 44, "COW");
  assert.deepEqual(single.split("\n"), [" ______", "( Moo. )", " ------", "COW"]);
  assert.ok(!single.includes("<"));
  assert.ok(!single.includes(">"));

  const wrapped = cowthink("A little wisdom for a little cow.", 15, "ART");
  const lines = wrapped.split("\n");
  assert.deepEqual(lines, [
    " _________________",
    "( A little wisdom )",
    "( for a little    )",
    "( cow.            )",
    " -----------------",
    "ART",
  ]);
  assert.equal(lines[1].length, lines[2].length);
  assert.equal(lines[2].length, lines[3].length);

  assert.deepEqual(cowthink("abcdefghijkl\n\nmoo", 5, "  o").split("\n"), [
    " _______",
    "( abcde )",
    "( fghij )",
    "( kl    )",
    "(       )",
    "( moo   )",
    " -------",
    "  o",
  ]);
});
test("cowthink preserves accented text, custom artwork, and control stripping", () => {
  const localized = "À vaca é sábia; amanhã dirá: î, ó, ü, ñ.";
  assert.ok(cowthink(localized).includes(`( ${localized} )`));

  const bunny = "  o\n   o   \\\n        \\ /\\";
  const rendered = cowthink("Hop.", 44, bunny);
  assert.ok(rendered.endsWith(`\n${bunny}`));
  assert.ok(!rendered.includes("(oo)"));

  const defaultThought = cowthink("Moo.");
  assert.ok(defaultThought.endsWith(DEFAULT_THINK_COW));
  assert.ok(defaultThought.includes("        o   ^__^"));
  assert.ok(defaultThought.includes("         o  (oo)\\_______"));

  const markup = cowthink("<script>alert(1)</script>\u0007", 44, "X");
  assert.ok(markup.includes("( <script>alert(1)</script> )"));
  assert.ok(!markup.includes("\u0007"));
  assert.ok(!markup.includes("&lt;"));
});
