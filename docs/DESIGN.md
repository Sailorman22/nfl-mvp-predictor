# The Whiteboard

**Why.** The first version, a 3D night field, was loud. This one should feel elegant and premium while keeping the motion and the football.

**For.** Anyone curious about sports, tech, or both. They should be impressed in five seconds and never need a glossary.

**The idea.** A coach's whiteboard where every chart is a play. Players are photo magnets, and each route runs one yard per 1% MVP chance.

## The page
1. **The race.** Routes draw themselves upfield. It opens on the model mixed with the executives' survey, and a switch shows the stats alone. Anyone who loses ground runs a comeback.
2. **The cards.** Pinned up with magnets. Each flips around its magnet to show similar seasons.
3. **Position bias.** A defender sits on Jaxon Smith-Njigba's slant. Turn the bias off and he runs a sluggo past him.
4. **The simulator.** Change stats and results, and the routes redraw.
5. **The final call.** Every simulated finish is a stroke along its winner's route. The winner gets circled.
6. **What everyone else needs.** Each player's way to first, by his own play or a collapse ahead of him.
7. **The buzz.** One marker line per player runs through headlines, the model and team executives.
8. **The receipts.** A check or an X for every season since 1999.

## Rules
- **One formation.** `web/src/board/formation.ts` gives each player a spot and a route once, so he runs the same route in every section.
- **Color.** Black ink, one blue marker for whoever leads, one red marker for defenders, misses and circles. Team colors stay on magnets, cards and the buzz lines.
- **Type.** Mona Sans, slightly wide. Handwriting is only for short coach's notes and yard numbers.
- **No betting odds in any prediction.** They appear once, as a comparison with the final call.
- **Show the record.** Each headline number says how often it has been right at this point in past seasons.
- **Only possible futures.** Both teams cannot win the same game, seeds follow the league's tie-break rules, and stats stop at NFL single-game records.
- **Motion is a choice.** The site follows the device setting and has its own switch. Everything works with motion off.

## Approaches considered
- **The whiteboard** (chosen): playful and clean, and every chart gets a football reason to move.
- **The playbook:** the same plays as fine print on deep blue. Elegant, less playful.
- **The film room:** glowing pen on a dark room. Too close to the old site.

## Not doing
Social feeds, accounts, or betting advice.
