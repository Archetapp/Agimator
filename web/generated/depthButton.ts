import { DomComponent, type ColorResolver, type Document, type PropValue, type TextStyleResolver } from "../src/index.js";
import { brainblastBundle } from "./bundle.js";

/** Values of `role`. */
export type DepthButtonRole = "primary" | "secondary" | "neutral" | "destructive" | "success";

/** Values of `size`. */
export type DepthButtonSize = "large" | "hero" | "medium" | "small" | "icon" | "card" | "chip";

/** Values of `chipTone`. */
export type DepthButtonChipTone = "neutral" | "wrong" | "right" | "dimmed";

/** The states in `components/depthButton.bba.json`. */
export type DepthButtonState = "idle" | "pressed" | "hovered" | "disabled" | "chipPressed";

/** Events `components/depthButton.bba.json` sends. */
export type DepthButtonEvent = "tap";

/** Values the host passes to `depthButton`. Unset ones use the file's defaults. */
export interface DepthButtonProps {
  /** The label, e.g. UNLOCK NOW. Shown as is: pass text already localized for the reader. */
  title?: string;
  /** primary is the filled call to action; secondary the bordered card fill; neutral the borderless surfaces.grouped fill; destructive the wrong-answer red fill with a 28% darker ledge, as the question feedback Continue button (iOS regularTinted depthDarkeningOpacity 0.28); success the green CHECK or correct-answer fill */
  role?: DepthButtonRole;
  enabled?: boolean;
  /** The preset (iOS DepthButtonStyle): large is the standard 48pt call to action; hero the 18pt-corner 20pt title; medium the 4pt-deep 15pt one; small the 10pt-corner 13pt inline one; icon a 4pt-deep square for one icon; card a 6pt-deep, 18pt-corner face for host content; chip the Tutor's suggestion and widget choice chip (iOS DerdBotChat.ChipControl): it hugs its one-line 15pt semibold label, on a 3pt ledge, and presses on a spring */
  size?: DepthButtonSize;
  /** A second line under the title (iOS RegularUIKitStyle subtitle). Shown as is: pass text already localized for the reader. */
  subtitle?: string;
  hasSubtitle?: boolean;
  /** A trailing chevron after the title (iOS includeTrailingChevron) */
  chevron?: boolean;
  /** Shows the icon slot before the title, for the host's own icon */
  leadingIcon?: boolean;
  /** The icon slot alone, centered, with no title (an icon button such as send) */
  iconOnly?: boolean;
  /** The 56-point drawing-board control. Use the icon preset and secondary role with the original tool artwork. */
  questionTool?: boolean;
  /** The drawing-board tool is open. Its face, outline and ledge use the selected blue palette. */
  toolSelected?: boolean;
  /** The host icon's side, measured from its image */
  iconSize?: number;
  /** Shows the icon slot after the title, for the host's own icon */
  trailingIcon?: boolean;
  /** Hides the title, icon and chevron (keeping their room) while the host shows its spinner in the content slot */
  loading?: boolean;
  /** No title: the face is a card whose content the host draws in the content slot, sized by minHeight and faceHeight */
  contentOnly?: boolean;
  /** CoursesTab.SubjectChip: a medium capsule with the rounded subject label or a bookmark and count. */
  courseFilter?: boolean;
  /** A selected course filter uses the blue face and ledge. */
  filterSelected?: boolean;
  /** A host's laid-out face height; the face fills it when taller than its content */
  faceHeight?: number;
  /** A host's own press (iOS UIControl.isHighlighted): shows the pressed state */
  highlighted?: boolean;
  /** A chip's look in a widget (iOS ChipControl.setColors and alpha): wrong is the red pick before it resets (the host sets neutral again 0.6s later), right the green answer, dimmed a neutral chip at 0.45 once the widget is solved (the host stops taking its taps) */
  chipTone?: DepthButtonChipTone;
  /** The soft drop shadow under the ledge (iOS shadow 7 at y 5); false keeps the ledge with no blur, e.g. the web sidebar App Store button */
  shadow?: boolean;
}

let loaded: Document | undefined;

function load(): Document {
  return (loaded ??= brainblastBundle().documents["depthButton"]!);
}

function defined(props: object): Record<string, PropValue> {
  return Object.fromEntries(Object.entries(props).filter((entry): entry is [string, PropValue] => entry[1] !== undefined));
}

/**
 * The app's action button: a rounded face extruded down into the ground, which presses flat while pressed. Its look comes from presets (size: large, hero, medium, small, icon, card, chip; role: primary, secondary, neutral, destructive), the same set as iOS Buttons.Brainblast.DepthButtonStyle; large is the iOS RegularButtonLayout the web LedgeButton and Android DepthButton follow (48pt face over a 6pt ledge, 18pt sides, corner 14, 17pt bold rounded, shadow 7 at y 5). Press timing is the UIKit Buttons.Brainblast one (0.1s press, 0.18s release, ease out); a press only sinks the face onto its ledge. Disabled is pressed flat with no shadow, because the ledge means pressable. The web's 2px hover lift is the hovered state. Hosts fill the icon, trailing icon and content slots and set the title, subtitle, chevron and loading. The chip size is the Tutor's suggestion and widget choice chip (iOS DerdBotChat.ChipControl): it hugs its label on a 3pt ledge, presses on its own spring (chipPressed) and takes chipTone and the widgetShake.
 *
 * Generated by `bba codegen` from `components/depthButton.bba.json`. Edit that file, not this one.
 */
export const depthButton = {
  /** The parsed file. */
  document: load,

  /** Builds the component as DOM, colored by the bundle theme in the current appearance unless resolvers are given. Mount it with `mount(container)`; listen with `on("tap", …)`. */
  create(props: DepthButtonProps, options: { resolveColor?: ColorResolver; resolveTextStyle?: TextStyleResolver; reduceMotion?: boolean } = {}): DomComponent {
    return new DomComponent(load(), { ...options, props: defined(props) });
  },
};
