/**
 * Runs inside the page: reads the rendered DOM as Handoff layers (the shape of `snapshotNodeSchema`).
 * It must stay self-contained, because Playwright sends its source to the browser.
 *
 * Layer IDs have to survive edits between versions, so they come from what an element is (a test ID,
 * an id, a link, its text) inside its nearest recorded parent, not from its position in the page.
 */
export function readLayers({ frameId, width, height, maxLayers }) {
  const nodes = [];
  const usedIds = new Set([frameId]);
  const round = (value) => Math.round(value * 100) / 100;
  const none = (unit = "px") => ({ value: null, unit, provenance: "unavailable", sourceProperty: null });
  // The property's name is left out: it says nothing the field doesn't, and a large app has a million of these.
  const from = (value, _property, unit = "px") => Number.isFinite(value) ? { value: round(value), unit, provenance: "source", sourceProperty: null } : none(unit);
  const measured = (value) => Number.isFinite(value) ? { value: round(value), unit: "px", provenance: "measured", sourceProperty: null } : none();
  const number = (value) => Number.parseFloat(value) || 0;
  const sides = ["Top", "Right", "Bottom", "Left"];
  const noSides = () => ({ top: none(), right: none(), bottom: none(), left: none() });
  const noSpacing = () => ({ rowGap: none(), columnGap: none(), itemGap: none() });
  const noLayout = { mode: null, direction: null, primaryAxisAlign: null, counterAxisAlign: null, wrap: null, constraints: {} };

  const hash = (text) => {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };

  // Any CSS color (rgb, oklch, color-mix, …) as 0–255 RGBA, read back from a one-pixel canvas.
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const colors = new Map();
  const rgba = (value) => {
    if (!value || value === "none" || !CSS.supports("color", value)) return null;
    if (!colors.has(value)) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      colors.set(value, a ? { r, g, b, a: Math.round((a / 255) * 100) / 100 } : null);
    }
    return colors.get(value);
  };
  const hex = (color) => `#${[color.r, color.g, color.b].map((part) => part.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  const unitColor = (color) => ({ r: +(color.r / 255).toFixed(4), g: +(color.g / 255).toFixed(4), b: +(color.b / 255).toFixed(4) });
  const solid = (color) => ({ type: "SOLID", visible: true, opacity: color.a, blendMode: "NORMAL", color: unitColor(color) });
  const paint = (color, property) => ({ color: hex(color), opacity: from(color.a, property, "ratio"), sourceStyleId: null });

  // Splits on commas that aren't inside brackets: shadow lists and background layers.
  const splitList = (value) => value.split(/,(?![^(]*\))/).map((part) => part.trim()).filter(Boolean);
  const shadows = (value) => value === "none" ? [] : splitList(value).flatMap((shadow) => {
    const colorText = /^[a-z-]+\([^)]*\)|#[0-9a-f]+/i.exec(shadow)?.[0];
    const color = rgba(colorText);
    if (!color) return [];
    const [x = 0, y = 0, radius = 0, spread = 0] = (shadow.replace(colorText, "").match(/-?[\d.]+px/g) ?? []).map(number);
    return [{ type: /\binset\b/.test(shadow) ? "INNER_SHADOW" : "DROP_SHADOW", visible: true, radius, spread, offset: { x, y }, color: { ...unitColor(color), a: color.a }, blendMode: "NORMAL" }];
  });

  // Design tokens: rules that set a property to exactly one CSS variable.
  const tokenProperties = {
    "color": "fills[0]", "background-color": "fills[0]", "border-color": "strokes[0]", "border-top-color": "strokes[0]",
    "border-radius": "cornerRadius", "border-top-left-radius": "cornerRadius", "padding": "padding", "gap": "itemSpacing", "font-size": "typography.fontSize",
    "box-shadow": "effects[0]",
  };
  const tokenRules = [];
  const collectRules = (rules) => {
    for (const rule of rules ?? []) {
      if (rule.conditionText !== undefined && rule.media && !matchMedia(rule.conditionText).matches) continue;
      if (rule.selectorText && rule.style) {
        for (const property of Object.keys(tokenProperties)) {
          const variable = /^var\((--[\w-]+)\)$/.exec(rule.style.getPropertyValue(property).trim())?.[1];
          if (variable) tokenRules.push({ selector: rule.selectorText, property, variable });
        }
      }
      if (rule.cssRules) collectRules(rule.cssRules);
    }
  };
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    try { collectRules(sheet.cssRules); } catch { /* A stylesheet from another address can't be read. */ }
  }
  const rootFontSize = number(getComputedStyle(document.documentElement).fontSize) || 16;
  const pixels = (value) => /^-?[\d.]+rem$/.test(value) ? number(value) * rootFontSize : /^-?[\d.]+px$/.test(value) ? number(value) : null;
  const textProperties = new Set(["color", "font-size"]);
  const tokensFor = (element, style, isText) => {
    const tokens = new Map();
    for (const { selector, property, variable } of tokenRules) {
      if (textProperties.has(property) !== isText) continue;
      let matches = false;
      try { matches = element.matches(selector); } catch { /* A nested or vendor selector. */ }
      if (!matches) continue;
      const value = style.getPropertyValue(variable).trim();
      const applied = style.getPropertyValue(property === "border-color" ? "border-top-color" : property === "border-radius" ? "border-top-left-radius" : property).trim();
      const color = rgba(value);
      // Only when this rule won: the variable's value is what the element ended up with.
      const applies = color ? JSON.stringify(color) === JSON.stringify(rgba(applied)) : pixels(value) !== null && pixels(value) === pixels(applied.split(" ")[0]);
      if (!applies) continue;
      const bindingPath = tokenProperties[property];
      tokens.set(bindingPath, {
        sourceId: variable, bindingPath, category: color ? "color" : property === "font-size" ? "typography" : "spacing",
        name: variable.slice(2), collectionId: null, collectionName: "CSS variables", mode: null, value: color ? hex(color) : value,
      });
    }
    return [...tokens.values()];
  };

  // React keeps component names on the DOM in development builds. Short names are minified ones.
  const rendered = new Set();
  const opened = new Set();
  const frameworkComponent = /(Provider|Context|Boundary|Router|Handler|Segment|Outlet|Slot|Suspense|Fragment|Routes|Primitive|Portal|Root|Layout|Page|App)$/;
  const componentFor = (element) => {
    const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
    // A closed dialog is an ancestor of its own trigger button, so being open takes a floating or dialog element.
    const style = getComputedStyle(element);
    const floats = style.position === "fixed" || (style.position === "absolute" && style.zIndex !== "auto") || element.closest('[role="dialog"],[role="alertdialog"],[aria-modal="true"],[popover],dialog[open]');
    for (let fiber = key ? element[key].return : null; fiber; fiber = fiber.return) {
      const type = typeof fiber.type === "object" ? fiber.type?.render ?? fiber.type?.type : fiber.type;
      const name = typeof type === "string" ? null : type?.displayName ?? type?.name;
      if (typeof name === "string" && name.length > 2) {
        rendered.add(name);
        if (floats) opened.add(name);
      }
    }
    for (let fiber = key ? element[key].return : null; fiber && typeof fiber.type !== "string"; fiber = fiber.return) {
      const type = typeof fiber.type === "object" ? fiber.type?.render ?? fiber.type?.type : fiber.type;
      const name = type?.displayName ?? type?.name;
      if (typeof name === "string" && /^[A-Z][A-Za-z0-9]{2,}$/.test(name) && !frameworkComponent.test(name)) return name;
    }
    return null;
  };

  const tagNames = {
    header: "Header", nav: "Navigation", main: "Main", footer: "Footer", aside: "Sidebar", section: "Section", article: "Article", form: "Form",
    ul: "List", ol: "List", li: "List item", button: "Button", a: "Link", input: "Input", textarea: "Text area", select: "Select", label: "Label",
    img: "Image", picture: "Image", video: "Video", canvas: "Canvas", svg: "Icon", iframe: "Embedded page", table: "Table", tr: "Table row", td: "Table cell", th: "Table heading", dialog: "Dialog",
  };
  const align = { start: "MIN", "flex-start": "MIN", normal: "MIN", center: "CENTER", end: "MAX", "flex-end": "MAX", "space-between": "SPACE_BETWEEN", "space-around": "SPACE_BETWEEN", "space-evenly": "SPACE_BETWEEN", stretch: "STRETCH", baseline: "BASELINE" };
  const media = new Set(["img", "picture", "video", "canvas", "iframe"]);
  const fields = new Set(["input", "textarea", "select"]);
  const ignored = new Set(["script", "style", "link", "template", "noscript", "meta", "title", "br", "wbr", "nextjs-portal", "vite-error-overlay"]);
  const generatedId = /^:|^_r_|^«|^(radix|headlessui|react-aria|mui|mantine)[-:]|^base-ui-|[-:]_r_[0-9a-z]+_|:r[0-9a-z]+:|[0-9a-f]{8,}|\d{4,}/i;

  // What makes this element itself, most deliberate first.
  const identity = (element, tag, text) => {
    const attribute = (name) => element.getAttribute(name)?.trim();
    const chosen = attribute("data-handoff-id") || attribute("data-testid") || attribute("data-test-id");
    if (chosen) return `@${chosen}`;
    const id = attribute("id");
    if (id && !generatedId.test(id)) return `#${id}`;
    for (const name of ["name", "href", "aria-label", "alt"]) {
      const value = attribute(name);
      if (value && !value.startsWith("data:")) return `${tag}[${name}=${value.slice(0, 200)}]`;
    }
    return text ? `${tag}:${text.slice(0, 200)}` : tag;
  };
  const makeId = (parent, key) => {
    const count = (parent.keys.get(key) ?? 0) + 1;
    parent.keys.set(key, count);
    const path = `${parent.path}/${key}${count > 1 ? `~${count}` : ""}`;
    let id = `${frameId}/${hash(path)}`;
    while (usedIds.has(id)) id += "_";
    usedIds.add(id);
    return { id, path, keys: new Map() };
  };

  const geometry = (rect, parentRect) => ({
    bounds: { x: measured(rect.left, "getBoundingClientRect().left"), y: measured(rect.top, "getBoundingClientRect().top"), width: from(rect.width, "width"), height: from(rect.height, "height") },
    layoutBounds: { x: measured(rect.left - parentRect.left, "left from parent"), y: measured(rect.top - parentRect.top, "top from parent"), width: from(rect.width, "width"), height: from(rect.height, "height") },
  });
  const weights = { 100: "Thin", 200: "Extra Light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semi Bold", 700: "Bold", 800: "Extra Bold", 900: "Black" };
  const fontFamily = (style) => style.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "") || null;
  const textDetails = (style, content) => {
    const color = rgba(style.color);
    const weight = Number(style.fontWeight) || 400;
    const size = number(style.fontSize);
    const lineHeight = style.lineHeight === "normal" ? null : number(style.lineHeight);
    const letterSpacing = style.letterSpacing === "normal" ? 0 : number(style.letterSpacing);
    return {
      fills: color ? [paint(color, "color")] : [],
      typography: {
        fontFamily: fontFamily(style), fontSize: from(size, "font-size"), fontWeight: weight,
        lineHeight: lineHeight === null ? none() : from(lineHeight, "line-height"), letterSpacing: from(letterSpacing, "letter-spacing"),
        textAlign: { center: "CENTER", right: "RIGHT", end: "RIGHT", justify: "JUSTIFIED" }[style.textAlign] ?? "LEFT", content,
      },
      payload: {
        textSegments: [{
          start: 0, end: content.length, characters: content,
          fontName: { family: fontFamily(style) ?? "", style: `${weights[Math.round(weight / 100) * 100] ?? "Regular"}${style.fontStyle === "italic" ? " Italic" : ""}` },
          fontSize: size, fontWeight: weight,
          lineHeight: lineHeight === null ? { unit: "AUTO" } : { unit: "PIXELS", value: lineHeight },
          letterSpacing: { unit: "PIXELS", value: letterSpacing },
          textCase: { uppercase: "UPPER", lowercase: "LOWER", capitalize: "TITLE" }[style.textTransform] ?? "ORIGINAL",
          textDecoration: /underline/.test(style.textDecorationLine) ? "UNDERLINE" : /line-through/.test(style.textDecorationLine) ? "STRIKETHROUGH" : "NONE",
          fills: color ? [solid(color)] : [], textStyleId: "", fillStyleId: "", boundVariables: {},
        }],
        fillPaintDetails: color ? [solid(color)] : [],
      },
    };
  };
  const addText = (slot, parentId, rect, parentRect, style, content, tokens) => {
    const details = textDetails(style, content);
    nodes.push({
      sourceNodeId: slot.id, parentSourceNodeId: parentId, sourceFrameId: frameId, name: content.slice(0, 120), type: "TEXT", visible: true,
      ...geometry(rect, parentRect), layout: noLayout, padding: noSides(), margins: noSides(), spacing: noSpacing(),
      fills: details.fills, strokes: [], styleReferences: [], typography: details.typography, tokens,
      sourcePayload: { opacity: round(number(style.opacity)), ...details.payload },
    });
  };

  const intersects = (rect, clip) => rect.width > 0 && rect.height > 0 && rect.right > clip.left && rect.bottom > clip.top && rect.left < clip.right && rect.top < clip.bottom;
  const textOf = (element) => element.innerText?.replace(/\s+/g, " ").trim() ?? "";
  const rangeRect = (target) => {
    const range = document.createRange();
    range.selectNodeContents(target);
    return range.getBoundingClientRect();
  };
  let dropped = 0;

  const walk = (element, parent, clip) => {
    const tag = element.tagName.toLowerCase();
    if (ignored.has(tag)) return;
    const style = getComputedStyle(element);
    if (style.display === "none" || number(style.opacity) === 0) return;
    const children = [...element.children];
    const passThrough = () => children.forEach((child) => walk(child, parent, clip));
    if (style.display === "contents") return passThrough();

    const rect = element.getBoundingClientRect();
    const hidden = style.visibility !== "visible";
    const clips = /hidden|clip|auto|scroll/.test(style.overflowX + style.overflowY);
    const innerClip = clips ? { left: Math.max(clip.left, rect.left), top: Math.max(clip.top, rect.top), right: Math.min(clip.right, rect.right), bottom: Math.min(clip.bottom, rect.bottom) } : clip;
    if (hidden || !intersects(rect, clip)) {
      if (clips && !hidden) return;
      children.forEach((child) => walk(child, parent, innerClip));
      return;
    }

    const background = rgba(style.backgroundColor);
    const padding = sides.map((side) => number(style[`padding${side}`]));
    const borders = sides.map((side) => style[`border${side}Style`] === "none" ? 0 : number(style[`border${side}Width`]));
    const borderColor = borders.some(Boolean) ? rgba(style[`border${sides[borders.findIndex(Boolean)]}Color`]) : null;
    const effects = shadows(style.boxShadow);
    const draws = Boolean(background || borderColor || effects.length || style.backgroundImage !== "none");
    const isMedia = media.has(tag);
    const isField = fields.has(tag);
    const ownText = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    const inlineOnly = children.every((child) => getComputedStyle(child).display === "inline" && !child.querySelector("img,svg,video,canvas,input,button,select,textarea") && !["svg", "img"].includes(child.tagName.toLowerCase()));
    const fieldText = isField ? (tag === "select" ? element.selectedOptions[0]?.text : ["checkbox", "radio", "range", "color", "file"].includes(element.type) ? "" : element.type === "password" ? "•".repeat(element.value.length) || element.placeholder : element.value || element.placeholder) ?? "" : "";
    const isText = !isMedia && !isField && tag !== "svg" && ownText && inlineOnly;
    const content = isText ? textOf(element) : "";

    if (!draws && !isText && !isMedia && !isField && tag !== "svg" && !ownText && children.length === 1 && !padding.some(Boolean) && !element.hasAttribute("data-handoff-id") && !element.hasAttribute("data-testid")) {
      const only = children[0].getBoundingClientRect();
      // A wrapper that draws nothing and is the size of its one child adds nothing to inspect.
      if (Math.abs(only.width - rect.width) < 1 && Math.abs(only.height - rect.height) < 1) return walk(children[0], parent, innerClip);
    }
    if (nodes.length >= maxLayers) { dropped += 1; return; }

    const component = componentFor(element);
    const isComponent = Boolean(component && component !== parent.component);
    const plainText = isText && !draws && !padding.some(Boolean);
    const slot = makeId(parent, identity(element, tag, content));
    if (plainText) {
      if (content) addText(slot, parent.id, rect, parent.rect, style, content, tokensFor(element, style, true));
      return;
    }

    const flex = /flex/.test(style.display);
    const grid = /grid/.test(style.display);
    const column = /column/.test(style.flexDirection);
    const gap = (value) => value === "normal" ? 0 : number(value);
    const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map((value) => /%/.test(value) ? Math.min(rect.width, rect.height) / 2 : Math.min(number(value), Math.min(rect.width, rect.height) / 2)).map(round);
    const fills = background ? [paint(background, "background-color")] : [];
    const tokens = tokensFor(element, style, false);
    nodes.push({
      sourceNodeId: slot.id, parentSourceNodeId: parent.id, sourceFrameId: frameId,
      name: isComponent ? component : tagNames[tag] ?? (element.getAttribute("role") === "button" ? "Button" : "Container"),
      type: tag === "svg" ? "VECTOR" : isMedia ? "RECTANGLE" : isComponent ? "INSTANCE" : "FRAME", visible: true,
      ...geometry(rect, parent.rect),
      layout: flex || grid ? {
        mode: grid ? "GRID" : column ? "VERTICAL" : "HORIZONTAL", direction: grid ? null : style.flexDirection,
        primaryAxisAlign: align[style.justifyContent] ?? "MIN", counterAxisAlign: align[style.alignItems === "normal" ? "stretch" : style.alignItems] ?? "STRETCH",
        wrap: grid ? null : style.flexWrap !== "nowrap", constraints: {},
      } : { ...noLayout, mode: "NONE" },
      padding: Object.fromEntries(sides.map((side, index) => [side.toLowerCase(), from(padding[index], `padding-${side.toLowerCase()}`)])),
      margins: Object.fromEntries(sides.map((side) => [side.toLowerCase(), from(number(style[`margin${side}`]), `margin-${side.toLowerCase()}`)])),
      spacing: flex || grid ? { rowGap: from(gap(style.rowGap), "row-gap"), columnGap: from(gap(style.columnGap), "column-gap"), itemGap: from(gap(flex && column ? style.rowGap : style.columnGap), "gap") } : noSpacing(),
      fills, strokes: borderColor ? [paint(borderColor, "border-color")] : [], styleReferences: [], typography: null, tokens,
      sourcePayload: {
        opacity: round(number(style.opacity)), htmlTag: tag,
        ...(component && isComponent ? { mainComponentId: `code:${component}`, mainComponentName: component } : {}),
        ...(element.getAttribute("aria-label") ? { ariaLabel: element.getAttribute("aria-label") } : {}),
        ...(radii.some(Boolean) ? { cornerRadius: radii.every((value) => value === radii[0]) ? radii[0] : "MIXED", topLeftRadius: radii[0], topRightRadius: radii[1], bottomRightRadius: radii[2], bottomLeftRadius: radii[3] } : {}),
        ...(borderColor ? { strokeWeight: Math.max(...borders), strokeAlign: "INSIDE", strokeTopWeight: borders[0], strokeRightWeight: borders[1], strokeBottomWeight: borders[2], strokeLeftWeight: borders[3], strokePaintDetails: [solid(borderColor)] } : {}),
        ...(effects.length ? { effects } : {}),
        ...(background ? { fillPaintDetails: [solid(background)] } : {}),
        ...(style.backgroundImage !== "none" ? { cssBackgroundImage: style.backgroundImage.replace(/url\("?data:[^)]*\)/g, "url(data:…)").slice(0, 1000) } : {}),
        ...(clips ? { clipsContent: true } : {}),
        ...(flex ? { layoutMode: column ? "VERTICAL" : "HORIZONTAL" } : grid ? { layoutMode: "GRID", cssGridTemplateColumns: style.gridTemplateColumns } : {}),
      },
    });
    if (tag === "svg" || isMedia) return;

    const self = { id: slot.id, path: slot.path, keys: slot.keys, rect, component };
    if (isField) {
      if (fieldText) addText(makeId(self, "text"), slot.id, { left: rect.left + borders[3] + padding[3], top: rect.top + borders[0] + padding[0], width: Math.max(0, rect.width - borders[1] - borders[3] - padding[1] - padding[3]), height: Math.max(0, rect.height - borders[0] - borders[2] - padding[0] - padding[2]) }, rect, style, fieldText, []);
      return;
    }
    if (isText) {
      if (content) addText(makeId(self, "text"), slot.id, rangeRect(element), rect, style, content, tokensFor(element, style, true));
      return;
    }
    for (const child of element.childNodes) {
      if (child.nodeType === 1) walk(child, self, innerClip);
      else if (child.nodeType === 3 && child.textContent.trim()) {
        const textRect = rangeRect(child);
        const text = child.textContent.replace(/\s+/g, " ").trim();
        if (intersects(textRect, innerClip)) addText(makeId(self, `text:${text.slice(0, 200)}`), slot.id, textRect, rect, style, text, []);
      }
    }
  };

  const screenRect = { left: 0, top: 0, right: width, bottom: height, width, height };
  const pageColor = [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).backgroundColor].map(rgba).find(Boolean);
  nodes.push({
    sourceNodeId: frameId, parentSourceNodeId: null, sourceFrameId: frameId, name: "Screen", type: "FRAME", visible: true,
    ...geometry(screenRect, screenRect), layout: { ...noLayout, mode: "NONE" }, padding: noSides(), margins: noSides(), spacing: noSpacing(),
    fills: pageColor ? [paint(pageColor, "background-color")] : [], strokes: [], styleReferences: [], typography: null, tokens: [],
    sourcePayload: { opacity: 1, clipsContent: true, ...(pageColor ? { fillPaintDetails: [solid(pageColor)] } : {}) },
  });
  const root = { id: frameId, path: "", keys: new Map(), rect: screenRect, component: null };
  for (const child of document.body.children) walk(child, root, screenRect);
  return { nodes, dropped, rendered: [...rendered], opened: [...opened] };
}
