---
name: Repoans
description: Answers from a clinical team's own files, read beside the evidence
colors:
  primary: "#00332f"
  primary-hover: "#114b46"
  tint: "#d1e7e3"
  evidence: "#fde68a"
  error: "#ba1a1a"
  error-tint: "#ffdad6"
  page: "#f8faf8"
  card: "#ffffff"
  low: "#f3f4f2"
  ink: "#191c1c"
  soft: "#404847"
  outline: "#707977"
  line: "#bfc8c6"
typography:
  headline:
    fontFamily: "Crimson Pro, Georgia, serif"
    fontSize: "1.5rem"
    fontWeight: 600
  body:
    fontFamily: "Commissioner, system-ui, sans-serif"
    fontSize: "0.875rem"
    lineHeight: "1.375rem"
  mono:
    fontFamily: "Source Code Pro, ui-monospace, monospace"
    fontSize: "0.75rem"
rounded:
  citation: "4px"
  tile: "8px"
  row: "12px"
  card: "16px"
  control: "99px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.card}"
    rounded: "{rounded.control}"
  citation:
    backgroundColor: "{colors.evidence}"
    textColor: "{colors.ink}"
    rounded: "{rounded.citation}"
---

# Design System: Repoans

## Overview

The look comes from the Stitch project "Repoans Clinical Research App". Its 12 screens are in `screens/`. Those files are references: their sample text and "states" footers are not part of the app.

## Colors

- **Deep green** marks actions, links and the current page.
- **Yellow** marks evidence only: citation numbers and highlighted lines.
- **Red** marks errors and deletion.
- White cards sit on a near-white page. Input borders use the darker outline color so they stay visible.

## Typography

Crimson Pro for headings, Commissioner for text, and Source Code Pro for file paths, sizes, dates and study numbers in answers. Source Code Pro keeps 0 and O apart. All are served from `public/fonts/`.

## Layout

Ask becomes two equal panes once a source is open. Library puts the folder tree left and the folder or document right; search results use one column. Below 820px the source covers the screen, the tree is hidden, and a menu button at the top left opens a drawer.

## Components

- **Card:** white, thin border, 16px corners, very light shadow.
- **Citation:** a yellow number in brackets. The open source has a green outline.
- **Service names:** the pages don't name the service that writes answers or reads scans. The README says what is sent to it.
- **Icons:** Material Symbols in `public/icons.svg`.

## Do's and Don'ts

- **Do** keep an answer and its evidence visible together on wide screens.
- **Do** highlight only the lines that support the statement.
- **Don't** use yellow for warnings, buttons or decoration.
- **Don't** load fonts, icons or scripts from other sites. The security policy blocks them.
- **Don't** make model-written wording look like approved text.
