---
name: "存档期 Admin — Unified Management Console"
description: "Enterprise multi-platform SaaS operations & financial governance console design system for 存档期 Admin (CunDangQi Admin)."
---

## Overview

**存档期 Admin (CunDangQi Admin)** is an enterprise-grade, multi-platform SaaS management console governing WeChat Mini Program, Web, iOS, and Android client applications under a unified identity, business domain, and financial settlement engine.

The visual direction follows a **Clean Enterprise SaaS / High-Information-Density Workspace** aesthetic:
- **Clarity over decoration:** Crisp `#FFFFFF` surface cards over a cool `#F6F7FB` canvas, separated by subtle `#E9EBF2` hairline borders rather than heavy drop shadows or decorative gradients.
- **Authoritative Indigo accent:** `#5146D8` anchors primary actions, active navigation states, and key data series, paired with `#EEF0FF` soft tint highlights.
- **Strict semantic discipline:** Financial receivables, actual cash settlements, and environment badges (`PROD` vs `STAGING` / `DEV`) use distinct, unambiguous status tokens.

## Colors

The palette preserves the exact brand and semantic hexes specified for 存档期 Admin, paired with accessible container and foreground tokens for high-density tables, badges, and charts.

- **Primary (`#5146D8`):** Primary buttons, active sidebar items, focus rings, and primary chart series.
- **Background (`#F6F7FB`) & Surface (`#FFFFFF`):** Layered workspace canvas and elevated content cards.
- **Text Primary (`#202333`) & Muted (`#8991A5` / `#5F5D67`):** High-contrast slate ink for data tables and secondary metadata.
- **Semantic Status:** `success` (`#20A47A`), `warning` (`#E9A23B`), `danger` (`#E45B68`), and `info` (`#3B82F6`) with soft tinted containers for status pills and alerts.

### Dark Mode Palette (Low-Conflict Slate-Navy)

To avoid harsh pure-black contrast or overly saturated neon pills in dark mode, all dark surfaces use a calm, stepped slate-navy hierarchy (`#12141E` → `#181B28` → `#1F2334` → `#262B40`) paired with softened indigo (`#6B62E8`) and muted semantic containers:

- **Dark Canvas (`#12141E`) & Dark Surface (`#181B28`):** Soft deep slate-navy with subtle `#2A2F45` hairline borders (`dark-border`), eliminating harsh gridlines.
- **Softened Indigo (`#6B62E8`) & Muted Tint (`#242646`):** Desaturated slightly from light-mode `#5146D8` so primary buttons and active nav items remain legible without visual vibration.
- **Muted Semantic Containers:** Deep, low-chroma tinted backgrounds (`#142E27`, `#2E2414`, `#331B22`, `#17253D`) with soft pastel foregrounds (`#6ED9B4`, `#F2C572`, `#F496A0`, `#8AB8FA`) so status badges and `PROD` pills blend naturally.

```yaml
colors:
  primary: "#5146D8"
  on-primary: "#FFFFFF"
  primary-hover: "#4538C5"
  primary-light: "#EEF0FF"
  on-primary-light: "#2100A4"
  background: "#F6F7FB"
  on-background: "#202333"
  surface: "#FFFFFF"
  on-surface: "#202333"
  surface-container-low: "#F9FAFC"
  surface-container: "#F1F3F8"
  surface-container-high: "#E9EBF2"
  on-surface-variant: "#5F5D67"
  text-secondary: "#8991A5"
  border: "#E9EBF2"
  outline: "#C8C5D1"
  success: "#20A47A"
  on-success: "#0B291E"
  success-container: "#E7F7F1"
  on-success-container: "#0E6247"
  warning: "#E9A23B"
  on-warning: "#202333"
  warning-container: "#FEF5E7"
  on-warning-container: "#7A4B08"
  danger: "#E45B68"
  on-danger: "#1F2231"
  danger-container: "#FDECEF"
  on-danger-container: "#9E2230"
  info: "#3B82F6"
  on-info: "#0F172A"
  info-container: "#EFF6FF"
  on-info-container: "#1D4ED8"
  dark-primary: "#6B62E8"
  dark-on-primary: "#FFFFFF"
  dark-primary-hover: "#7B72F2"
  dark-primary-light: "#242646"
  dark-on-primary-light: "#C7C4FF"
  dark-background: "#12141E"
  dark-on-background: "#E8EAF2"
  dark-surface: "#181B28"
  dark-on-surface: "#E8EAF2"
  dark-surface-container-low: "#1F2334"
  dark-surface-container: "#262B40"
  dark-surface-container-high: "#2E344D"
  dark-on-surface-variant: "#A6ADC8"
  dark-text-secondary: "#7C849E"
  dark-border: "#2A2F45"
  dark-outline: "#3D4463"
  dark-success: "#34B88C"
  dark-on-success: "#071D15"
  dark-success-container: "#142E27"
  dark-on-success-container: "#6ED9B4"
  dark-warning: "#E5A94C"
  dark-on-warning: "#1C1508"
  dark-warning-container: "#2E2414"
  dark-on-warning-container: "#F2C572"
  dark-danger: "#E66E7A"
  dark-on-danger: "#1F0D11"
  dark-danger-container: "#331B22"
  dark-on-danger-container: "#F496A0"
  dark-info: "#609BF8"
  dark-on-info: "#0A1424"
  dark-info-container: "#17253D"
  dark-on-info-container: "#8AB8FA"
```

## Typography

A clean geometric-sans and neo-grotesque pairing optimized for bilingual Chinese/English enterprise interfaces, dense data tables, and tabular financial figures. Monospace (`Source Code Pro`) is reserved for IDs, version numbers, API endpoints, and audit hashes.

```yaml
typography:
  display-md:
    fontFamily: "Afacad Flux"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Afacad Flux"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 32px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Afacad Flux"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.2px
  title-lg:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
```

## Layout & Spacing

Designed for a **1440×900** desktop baseline with responsive adaptation down to **1280px** laptops and collapsible navigation:
- **Left Sidebar:** Fixed `240px` width (`64px` in collapsed icon mode), collapsible navigation groups, active item highlighted with `#EEF0FF` background and `#5146D8` text/icon.
- **Top Global Bar:** Fixed `64px` height containing breadcrumbs, global `⌘K` search, quick actions, notification center, prominent `PROD` / `STAGING` / `DEV` environment badge, and admin profile menu.
- **Main Content Area:** Adaptive width with `24px` (`gutter-lg`) outer padding and a 12-column CSS Grid with `16px` (`gutter-md`) or `20px` gutters.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 24px
  page-margin: 24px
```

## Elevation & Depth

- **Soft Layered Surface Hierarchy:** Cards and panels sit on `#FFFFFF` (`surface`) over `#F6F7FB` (`background`), bounded by crisp `1px solid #E9EBF2` (`border`).
- **Tactile Micro-Elevation:** Primary action buttons, active floating tooltips, dropdowns, and detail drawers use a whisper-light ambient shadow (`0 4px 16px rgba(32, 35, 51, 0.06)`) without heavy drop shadows or glassmorphism blurs.
- **2-Tier KPI Card Rhythm:** KPI cards pair a clean upper metric zone with a subtle `#F9FAFC` (`surface-container-low`) bottom footer strip (or soft divider) for delta pills and comparison metadata, plus a circular (`rounded-full`) icon well in the top-right corner.
- **No Decorative Card Gradients:** Keep card surfaces solid `#FFFFFF` for enterprise readability; reserve subtle tonal fills for chart bars, icon wells, and status pills.

## Shapes

Generous, tactile SaaS corner radii inspired by modern high-craft dashboards—balancing crisp table precision with approachable `10px` controls and `16px` card containers:

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 12px
  lg: 16px
  xl: 20px
  full: 9999px
```

- **Outer Cards & Chart Panels:** `rounded-lg` (`16px`) for primary containers, `rounded-md` (`12px`) for nested sub-cards and floating chart tooltips.
- **Buttons, Inputs & Sidebar Active Pills:** `rounded` (`10px`) for all interactive controls, search bars, and active nav items.
- **Checkboxes & Compact Badges:** `rounded-sm` (`6px`) for checkboxes and compact mono ID tags.
- **Status Pills, Delta Chips & Icon Wells:** `rounded-full` (`9999px`) for all status badges, percentage trend pills (`+12.4%`), and circular KPI icon containers.

## Motion & Micro-interaction

Motion is crisp, purposeful, and understated. Interactive controls respond immediately; drawers and modals decelerate smoothly on entry.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Direct, operational, and audit-ready. Avoid marketing fluff or vague copy.
- **Terminology:** Strictly distinguish financial concepts—never label **待收款业务余额 (Receivable Balance)** or **合作报价 (Quoted Amount)** as **实际收入 (Actual Revenue)**.
- **Data Formatting:** Use `tabular-nums` for all currency (`¥128,450.00`), counts, percentages, and timestamps (`2026-12-11 14:32`). Mask sensitive identifiers by default (e.g. `138****8024`, `wx_o9X***2kL`).
- **Action Labels:** Verb-first operational labels (`导出对账单`, `撤销会话`, `审批发布`, `确认差额调整`), never generic `确定` or `提交` alone.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
