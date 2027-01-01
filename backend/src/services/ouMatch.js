// SQL: is this organizational unit the target one, or below it? "/Students/Grade 1"
// covers "/Students/Grade 1/Room 5" but not "/Students/Grade 10". Both are SQL
// expressions, never values. The same rule as ouMatchesPrefix() in google.js.
const ouWithin = (ou, target) => `(${ou} = rtrim(${target}, '/') OR starts_with(${ou}, rtrim(${target}, '/') || '/'))`;

module.exports = { ouWithin };
