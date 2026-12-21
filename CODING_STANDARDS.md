# Coding standards

Read at review. CI and the pre-commit hook already enforce what a script can
check (`tests/check-*.sh`); these are the judgement calls.

## Tests: one source for the current program

- A case that checks the current program's order, roster or day split reads
  it from `tests/lib/program.js`, so a program change is one edit there. Only
  a migration case, which pins what a past config version saved, keeps its
  own literal list.

## React: the app renders synchronously

- App mounts with the legacy `ReactDOM.render` (`js/components/App.jsx`), so
  a setState outside a React event handler, such as in a promise callback,
  re-renders before the next line runs. A global set during render (such as
  `setActiveExercises`) is already current there; a finding that assumes
  batched rendering is not a bug until the app moves to `createRoot`.
