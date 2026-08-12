import type {
  StudioDocument,
  StudioElement,
  StudioTheme,
  StudioTokenBindings,
} from "./studio-types";

function tokenColor(
  theme: StudioTheme,
  token: string | undefined,
): string | undefined {
  return token ? theme.colors[token] : undefined;
}

function tokenFont(
  theme: StudioTheme,
  token: StudioTokenBindings["fontFamily"],
): string | undefined {
  return token ? theme.fonts[token] : undefined;
}

/** Resolve semantic design tokens without mutating the persisted Studio object. */
export function resolveStudioElementTokens(
  element: StudioElement,
  theme: StudioTheme,
): StudioElement {
  const bindings = element.tokenBindings;
  if (!bindings) return element;
  const fillColor = tokenColor(theme, bindings.fillColor);
  const strokeColor = tokenColor(theme, bindings.strokeColor);
  const textColor = tokenColor(theme, bindings.textColor);
  const fontFamily = tokenFont(theme, bindings.fontFamily);
  const shared = {
    ...element,
    style: {
      ...element.style,
      fill:
        element.style?.fill && fillColor
          ? { ...element.style.fill, color: fillColor }
          : element.style?.fill,
      stroke:
        element.style?.stroke && strokeColor
          ? { ...element.style.stroke, color: strokeColor }
          : element.style?.stroke,
    },
  } as StudioElement;
  switch (shared.type) {
    case "text":
      return {
        ...shared,
        textStyle: {
          ...shared.textStyle,
          ...(textColor ? { color: textColor } : {}),
          ...(fontFamily ? { fontFamily } : {}),
        },
      };
    case "shape":
      return shared.textStyle
        ? {
            ...shared,
            textStyle: {
              ...shared.textStyle,
              ...(textColor ? { color: textColor } : {}),
              ...(fontFamily ? { fontFamily } : {}),
            },
          }
        : shared;
    case "metric":
      return {
        ...shared,
        valueStyle: {
          ...shared.valueStyle,
          ...(textColor ? { color: textColor } : {}),
          ...(fontFamily ? { fontFamily } : {}),
        },
        labelStyle: {
          ...shared.labelStyle,
          ...(fontFamily ? { fontFamily } : {}),
        },
      };
    case "quote":
      return {
        ...shared,
        quoteStyle: {
          ...shared.quoteStyle,
          ...(textColor ? { color: textColor } : {}),
          ...(fontFamily ? { fontFamily } : {}),
        },
        attributionStyle: shared.attributionStyle
          ? {
              ...shared.attributionStyle,
              ...(fontFamily ? { fontFamily } : {}),
            }
          : undefined,
      };
    case "icon":
      return {
        ...shared,
        color: tokenColor(theme, bindings.iconColor) ?? shared.color,
      };
    default:
      return shared;
  }
}

export function bindDefaultStudioTokens(
  document: StudioDocument,
): StudioDocument {
  const bind = (element: StudioElement): StudioElement => {
    if (element.tokenBindings) return element;
    const heading =
      element.role === "deck-title" || element.role === "slide-title";
    const bindings: StudioTokenBindings = {
      ...(element.role === "background" ? { fillColor: "background" } : {}),
      ...(element.type === "icon" ? { iconColor: "primary" } : {}),
      ...(["text", "shape", "metric", "quote"].includes(element.type)
        ? {
            textColor: heading ? "text" : "text",
            fontFamily: heading ? "heading" : "body",
          }
        : {}),
    };
    return Object.keys(bindings).length
      ? { ...element, tokenBindings: bindings }
      : element;
  };
  return {
    ...document,
    theme: {
      ...document.theme,
      masters: document.theme.masters.map((master) => ({
        ...master,
        elements: master.elements.map(bind),
      })),
      components: document.theme.components.map((component) => ({
        ...component,
        elements: component.elements.map(bind),
      })),
    },
    slides: document.slides.map((slide) => ({
      ...slide,
      sections: slide.sections.map((section) => ({
        ...section,
        blocks: section.blocks.map((block) => ({
          ...block,
          elements: block.elements.map(bind),
        })),
      })),
      elements: slide.elements.map(bind),
    })),
  };
}
