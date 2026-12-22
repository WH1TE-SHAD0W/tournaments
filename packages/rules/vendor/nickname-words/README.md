# Prohibited-word lists for nicknames (REG-008 item 15)

A nickname is refused when it holds an entry of these open-source lists (`docs/specs/registration.md`, REG-008
items 2 and 15). The files are vendored here, copied entry for entry and unchanged, so the app never downloads
anything at run time and has no new dependency. `node scripts/nickname-words.mjs` turns them into
`src/nicknameWordList.ts`, which the rules package loads in the browser and on the server; a test
(`scripts/nicknameWords.test.ts`) checks the files' hashes and that the generated module is up to date.

| File | Source | Version | Licence | Entries |
|---|---|---|---|---|
| `cs` | [LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words), file `cs` | commit `5faf2ba42d7b1c0977169ec3611df25a3c08eb13` (sha256 `90706df86709bade…`) | CC BY 4.0 (`LICENSE-LDNOOBW`) | 41 |
| `en` | the same repository, file `en` | the same commit (sha256 `af851ecef1d5f212…`) | CC BY 4.0 (`LICENSE-LDNOOBW`) | 403 |
| `sk.json` | the `sk` array of `data/build.json` in the npm package [`washyourmouthoutwithsoap`](https://www.npmjs.com/package/washyourmouthoutwithsoap) | 1.0.2 (`sha512-N008S6j3VoPgjUwvW1Q2roTYg9Xuy1LfR/R4BdjddhzM8YBNgIR4FpSQ9zVmNkvpi/fS9cfAQLSjWKXE3wQ1zA==`) | MIT, © 2018 Andrew Sliwinski (`LICENSE-washyourmouthoutwithsoap`) | 140 |

## Attribution (CC BY 4.0)

`cs` and `en` are "List of Dirty, Naughty, Obscene, and Otherwise Bad Words" by the LDNOOBW contributors
(<https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words>), commit
`5faf2ba42d7b1c0977169ec3611df25a3c08eb13`, licensed under CC BY 4.0
(<https://creativecommons.org/licenses/by/4.0/>; full text in `LICENSE-LDNOOBW`). The files themselves are not
modified. Changes made at load: every entry is folded (lower case, diacritics removed, the digits `0 3 4 5 7` and `1`
read as letters, other characters separating words), entries that fold to no letters are skipped, and the folded
entries listed in `excluded.txt` are excluded.

`sk.json` is from `washyourmouthoutwithsoap` 1.0.2, MIT licence, Copyright (c) 2018 Andrew Sliwinski; the copyright
and permission notice is in `LICENSE-washyourmouthoutwithsoap`. Its entries are machine translations of an English
list. It is folded and filtered at load in the same way.

## Exclusions

`excluded.txt` lists, one per line, the folded entries that are not used. The only reason an entry is listed is that,
once folded, it equals an ordinary, inoffensive Slovak word or a Slovak first name or surname (machine translation and
folding produce such entries; for example the Slovak "horný" folds to an English entry). Add or remove one only with
that reason, then run `node scripts/nickname-words.mjs`.

Never log, return or show which entry a nickname matched.
