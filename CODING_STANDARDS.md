# Coding standards

Read at review. CI and the pre-commit hook already enforce what a script can
check (`tests/check-*.sh`); these are the judgement calls.

## Tests: one source for the current program

- A case that checks the current program's order, roster or day split reads
  it from `tests/lib/program.js`, so a program change is one edit there. Only
  a migration case, which pins what a past config version saved, keeps its
  own literal list.
