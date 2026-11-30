# Security policy

shrinkr exists to remove private data from images, so a file that keeps private data after stripping is a security issue. Thank you for helping keep it and the people whose photos pass through it safe.

## Supported versions

Security fixes go into the latest release. Please upgrade to the newest version before reporting.

## Report a vulnerability privately

Please **don't post sensitive files in a public issue**. Report through [GitHub's private vulnerability reporting](https://github.com/ckgiri/shrinkr/security/advisories/new), or email **ckgdev@gmail.com**.

Include the shrinkr version, the runtime or browser, the function and options you used, and what happened. If you can, attach a sample file with the same structure but no personal data (for example, the same camera model's photo of a blank wall, with made-up GPS written in). You'll get an acknowledgement, a fix as soon as possible, and credit in the release notes if you'd like.

## What counts as a vulnerability

| Report privately | Open a normal issue |
|---|---|
| A file where `stripMetadata` or `shrink` leaves GPS, serial numbers, names or other private data behind, when the sample can't be made non-personal | The same, with a sample file that has nothing personal in it: use the "Metadata not removed" template |
| A file that makes shrinkr hang, use unbounded memory, or throw something other than `ShrinkrError` | A file shrinkr rejects as damaged that other tools open |
| A stripped file that no longer decodes, or whose pixels changed | A format or block you think should be kept or removed by default |
| | A missing option or feature |

Known limits that are documented in the README's [Limits](README.md#limits) section, such as GIF files not being stripped, are not vulnerabilities. If you think one of them could be closed, a normal issue is welcome.
