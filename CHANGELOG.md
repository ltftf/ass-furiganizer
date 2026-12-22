# Changelog

## [1.1.0] - 2026-08-22

### Added

- remove_inline_furigana

## [1.2.0] - 2026-08-30

### Added

- dialogue repositioning with the `\an` tag
- use_inline_furigana

## [1.2.1] - 2026-08-31

### Added

- warning when use_inline_furigana is used

## [1.2.2] - 2026-09-10

### Changed

- improved furigana horizontal positioning

## [1.3.0] - 2026-09-13

### Removed

- add_suffix option
- prompting for use_inline_furigana

### Changed

- use_inline_furigana only works with the normal ascii parentheses

## [1.4.0] - 2026-11-18

### Added

- automatically use JPN subtitles attached to the .mkv video
- remove_unsupported_chars option
- --verbose option

### Changed

- config file is created on the first program run instead of the `postinstall` script

### Fixed

- incorrect placement of chunks that contain spaces

## [1.4.1] - 2026-12-21

### Fixed

- the problem with overlapping dialogues where they would drift away if a lot of consecutive dialogues start sooner than the last one ends. Now if an older dialogue disappears all the ones above it collapse downwards

## [1.4.2] - 2026-12-22

### Added

- sort the input subs by the start time in case it's wrong so that the dialogue overlap handling is correct
- warning about an unexpected subtitle format when extracting from MKV video

### Fixed

- sort the output dialogues by time to merge the separately processed parts
- don't add the unnecessary hard space (\h) dialogue

## [1.4.3] - 2026-12-22

### Fixed

- an error with extracting subtitle track