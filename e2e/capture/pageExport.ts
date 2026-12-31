import { Option } from "effect";

/**
 * Runs in the page (`bundle.ts` makes it one script). Writes what the page draws now as one HTML file with no script,
 * stylesheet or address of anything outside it, for Figma to import as layers. Every element becomes a `div` or `span`
 * with its computed styles inlined, so no browser default applies; shadow roots, slots and `display: contents` are
 * flattened, `::before` and `::after` become elements, and pictures and canvases become data.
 */

type Values = ReadonlyMap<string, string>;
interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
/** What the elements around one mean for how it is written. */
interface Around {
  /** The inherited properties as already written, so an element repeats none of them. */
  readonly inherited: Values;
  readonly display: string;
  readonly wraps: boolean;
  readonly scrolled: { readonly x: number; readonly y: number };
  /** The part of the window that nothing around the element cuts off. */
  readonly clip: Edges;
}

const SIDES = ["top", "right", "bottom", "left"] as const;
const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;
const INHERITED = [
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "font-variant-numeric",
  "letter-spacing",
  "line-height",
  "text-align",
  "text-indent",
  "text-transform",
  "white-space",
  "word-break",
  "overflow-wrap",
  "word-spacing",
];
/** Written only where they differ from their initial value. */
const OWN = [
  "z-index",
  "opacity",
  "float",
  "clear",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "align-content",
  "align-self",
  "justify-items",
  "justify-self",
  "order",
  "row-gap",
  "column-gap",
  "grid-template-columns",
  "grid-template-rows",
  "grid-auto-flow",
  "grid-column-start",
  "grid-column-end",
  "grid-row-start",
  "grid-row-end",
  "box-shadow",
  "filter",
  "backdrop-filter",
  "mix-blend-mode",
  "isolation",
  "clip-path",
  "translate",
  "rotate",
  "scale",
  "text-overflow",
  "vertical-align",
  "object-fit",
];
const BACKGROUND = ["background-size", "background-position", "background-repeat", "background-origin", "background-clip"];
const MASK = ["mask-size", "mask-position", "mask-repeat"];
/** How an SVG shape is painted, each with the value it has when nothing sets it. All are inherited. */
const PAINT: Values = new Map([
  ["fill", "rgb(0, 0, 0)"],
  ["fill-rule", "nonzero"],
  ["fill-opacity", "1"],
  ["stroke", "none"],
  ["stroke-width", "1px"],
  ["stroke-linecap", "butt"],
  ["stroke-linejoin", "miter"],
  ["stroke-dasharray", "none"],
  ["stroke-dashoffset", "0px"],
  ["stroke-opacity", "1"],
  ["text-anchor", "start"],
]);
const FONT = ["font-family", "font-size", "font-weight"];
const SKIPPED = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "LINK", "META", "TITLE", "OPTION", "DATALIST"]);
const UNDRAWN = new Set(["IFRAME", "VIDEO", "OBJECT", "EMBED"]);
const NO_TRANSFORM = new Set(["none", "matrix(1, 0, 0, 1, 0, 0)"]);

const escapeText = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeAttribute = (text: string): string => escapeText(text).replaceAll('"', "&quot;");
const isTextBox = (element: Element): element is HTMLInputElement | HTMLTextAreaElement =>
  element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
const touches = (box: Edges, clip: Edges): boolean => box.right > clip.left && box.left < clip.right && box.bottom > clip.top && box.top < clip.bottom;
const within = (box: Edges, clip: Edges): Edges => ({
  left: Math.max(box.left, clip.left),
  top: Math.max(box.top, clip.top),
  right: Math.min(box.right, clip.right),
  bottom: Math.min(box.bottom, clip.bottom),
});
/** One value when all sides have it, else each. */
const shorthand = (values: ReadonlyArray<string>): string => (new Set(values).size === 1 ? [...new Set(values)].join("") : values.join(" "));

/** Every element, the ones in shadow roots too. */
function everyElement(root: ParentNode): ReadonlyArray<Element> {
  return Array.from(root.querySelectorAll("*")).flatMap((element) =>
    Option.match(Option.fromNullOr(element.shadowRoot), { onNone: () => [element], onSome: (shadow) => [element, ...everyElement(shadow)] }),
  );
}

/** Figma has Inter and no `system-ui`, so the system's sans-serif names Inter first. */
const familyOf = (family: string): string => (/^(-apple-system|system-ui|BlinkMacSystemFont|ui-sans-serif)/.test(family) ? `Inter, ${family}` : family);

/** Chrome computes a mixed color as `color(srgb …)` or `oklab(…)`, which other readers don't know. */
function rgbWriter(): (value: string) => string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const pen = Option.getOrThrow(Option.fromNullOr(canvas.getContext("2d", { willReadFrequently: true })));
  const toRgb = (color: string): string => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha = 255] = pen.getImageData(0, 0, 1, 1).data;
    return `rgba(${red}, ${green}, ${blue}, ${Math.round((alpha / 255) * 1000) / 1000})`;
  };
  return (value) => value.replace(/\b(?:color|oklab|oklch|lab|lch)\([^()]*\)/g, toRgb);
}

const URLS = /url\("([^"]+)"\)/g;

/** The pictures the page draws, by address, each as a data URI. */
async function readPictures(warn: (problem: string) => void): Promise<Values> {
  const addresses = new Set<string>();
  for (const element of everyElement(document)) {
    if (element instanceof HTMLImageElement && element.currentSrc !== "") addresses.add(element.currentSrc);
    for (const pseudo of ["", "::before", "::after"]) {
      const style = getComputedStyle(element, pseudo);
      for (const name of ["background-image", "mask-image"])
        for (const [, address = ""] of style.getPropertyValue(name).matchAll(URLS)) addresses.add(address);
    }
  }
  const pictures = new Map<string, string>();
  for (const address of addresses) {
    if (address.startsWith("data:")) {
      pictures.set(address, address);
      continue;
    }
    try {
      const blob = await (await fetch(address)).blob();
      const read = Promise.withResolvers<string>();
      const reader = new FileReader();
      reader.onload = () => read.resolve(String(reader.result));
      reader.onerror = () => read.reject(new Error("unreadable"));
      reader.readAsDataURL(blob);
      pictures.set(address, await read.promise);
    } catch (cause) {
      warn(`the picture at ${address} is left out: ${String(cause)}`);
    }
  }
  return pictures;
}

/** The value every property has when nothing sets it. */
function readInitial(): Values {
  const plain = document.createElement("div");
  plain.style.setProperty("all", "initial");
  document.body.append(plain);
  const style = getComputedStyle(plain);
  const values = new Map([...OWN, ...BACKGROUND, ...MASK].map((name) => [name, style.getPropertyValue(name)]));
  plain.remove();
  return values;
}

async function exportPage(title: string): Promise<{ readonly html: string; readonly warnings: ReadonlyArray<string> }> {
  const warnings = new Set<string>();
  const warn = (problem: string) => {
    warnings.add(problem);
  };
  const initial = readInitial();
  const pictures = await readPictures(warn);
  const inRgb = rgbWriter();
  const pictureOf = (address: string): string => Option.getOrElse(Option.fromUndefinedOr(pictures.get(address)), () => "data:,");
  const embedded = (value: string): string => inRgb(value.replace(URLS, (_, address: string) => `url("${pictureOf(address)}")`));
  /** What is fixed to the window, written last and placed on the page itself. */
  const fixed: string[] = [];

  const oneLiners = new WeakMap<Element, boolean>();
  /** Whether all text of the paragraph an element belongs to is on one line, which another font must not break. */
  const isOneLine = (element: Element): boolean => {
    let block = element;
    while (/^(inline|contents)$/.test(getComputedStyle(block).display) && block.parentElement instanceof Element) block = block.parentElement;
    const maybeKnown = Option.fromUndefinedOr(oneLiners.get(block));
    if (Option.isSome(maybeKnown)) return maybeKnown.value;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let lowestTop = -Infinity;
    let highestBottom = Infinity;
    while (walker.nextNode()) {
      const range = new Range();
      range.selectNodeContents(walker.currentNode);
      for (const { top, bottom, width } of range.getClientRects()) {
        if (width === 0) continue;
        lowestTop = Math.max(lowestTop, top);
        highestBottom = Math.min(highestBottom, bottom);
      }
    }
    const answer = lowestTop < highestBottom;
    oneLiners.set(block, answer);
    return answer;
  };

  const inheritedOf = (style: CSSStyleDeclaration, unbroken: boolean): Values =>
    new Map(
      INHERITED.map((name) => {
        const value = inRgb(style.getPropertyValue(name));
        if (name === "font-family") return [name, familyOf(value)];
        if (name === "white-space" && unbroken) return [name, /^(pre|break-spaces)/.test(value) ? "pre" : "nowrap"];
        return [name, value];
      }),
    );
  const changedFrom = (around: Values, own: Values): ReadonlyArray<string> =>
    [...own].filter(([name, value]) => around.get(name) !== value).map(([name, value]) => `${name}:${value}`);

  /** An element's box and looks, without what it inherits. `sized` is for what has a size even inline, such as a picture. */
  const rulesOf = ({
    style,
    around,
    sized,
    changes,
  }: {
    readonly style: CSSStyleDeclaration;
    readonly around: Around;
    readonly sized: boolean;
    readonly changes: Readonly<Record<string, string>>;
  }): ReadonlyArray<string> => {
    const read = (name: string) => Option.getOrElse(Option.fromUndefinedOr(changes[name]), () => style.getPropertyValue(name));
    const rules: string[] = [];
    const add = (name: string, value: string) => {
      rules.push(`${name}:${inRgb(value)}`);
    };
    const display = read("display");
    const isLine = display === "inline" && !sized;
    const clamp = read("-webkit-line-clamp");
    if (clamp !== "none") {
      add("display", "-webkit-box");
      add("-webkit-box-orient", "vertical");
      add("-webkit-line-clamp", clamp);
    } else if (!["inline", "block", "list-item"].includes(display) || (sized && display !== "inline")) add("display", display);

    const position = read("position");
    const transform = read("transform");
    // A moved layer is also what its absolute descendants are placed against, even when it isn't moved now.
    const isFrame = transform !== "none" || read("will-change").includes("transform") || /paint|layout|strict|content/.test(read("contain"));
    if (position === "absolute") add("position", "absolute");
    else if (position !== "static" || isFrame) add("position", "relative");
    if (position === "absolute" || position === "relative")
      for (const name of ["left", "top"]) {
        const offset = read(name);
        if (offset !== "auto" && (position === "absolute" || offset !== "0px")) add(name, offset);
      }

    const paddings = SIDES.map((side) => read(`padding-${side}`));
    const margins = SIDES.map((side) => read(`margin-${side}`));
    const borders = SIDES.map((side) => {
      const [width, line, color] = [read(`border-${side}-width`), read(`border-${side}-style`), read(`border-${side}-color`)];
      return line === "none" || line === "hidden" || width === "0px" ? "none" : `${width} ${line} ${color}`;
    });
    const isPadded = paddings.some((padding) => padding !== "0px") || borders.some((border) => border !== "none");
    if (!isLine) {
      if (isPadded && read("box-sizing") === "border-box") add("box-sizing", "border-box");
      for (const name of ["width", "height"]) {
        const hundredths = parseFloat(read(name)) * 100;
        // Rounded up, so text keeps its line breaks; down where a wider item would move to the next row.
        if (read(name).endsWith("px")) add(name, `${(around.wraps ? Math.floor(hundredths + 0.01) : Math.ceil(hundredths - 0.01)) / 100}px`);
      }
      if (/flex/.test(around.display)) add("flex", "none");
    }
    if (margins.some((margin) => margin !== "0px")) add("margin", shorthand(margins));
    if (paddings.some((padding) => padding !== "0px")) add("padding", shorthand(paddings));
    if (new Set(borders).size === 1) {
      if (!borders.includes("none")) add("border", shorthand(borders));
    } else
      for (const [index, side] of SIDES.entries()) {
        const border = borders.slice(index, index + 1).join("");
        if (border !== "none") add(`border-${side}`, border);
      }
    const corners = CORNERS.map((corner) => read(`border-${corner}-radius`));
    if (corners.some((corner) => corner !== "0px")) {
      // An elliptical corner has two radii, which the shorthand writes apart.
      if (corners.some((corner) => corner.includes(" "))) for (const [index, corner] of CORNERS.entries()) add(`border-${corner}-radius`, corners.slice(index, index + 1).join(""));
      else add("border-radius", shorthand(corners));
    }

    const cuts = ["overflow-x", "overflow-y"].map((name) => read(name) !== "visible");
    if (sized) {
      if (!cuts.includes(true)) add("overflow", "visible");
    } else if (!cuts.includes(false)) add("overflow", "hidden");
    else for (const [index, name] of ["overflow-x", "overflow-y"].entries()) if (cuts.slice(index, index + 1).includes(true)) add(name, "clip");

    for (const name of OWN) if (read(name) !== initial.get(name)) add(name, read(name));
    const moves = [
      ...(around.scrolled.x === 0 && around.scrolled.y === 0 ? [] : [`translate(${-around.scrolled.x}px, ${-around.scrolled.y}px)`]),
      ...(NO_TRANSFORM.has(transform) ? [] : [transform]),
    ];
    if (moves.length > 0) add("transform", moves.join(" "));
    if (!NO_TRANSFORM.has(transform) || read("rotate") !== "none" || read("scale") !== "none") add("transform-origin", read("transform-origin"));

    if (inRgb(read("background-color")) !== "rgba(0, 0, 0, 0)") add("background-color", read("background-color"));
    for (const [image, names] of [
      ["background-image", BACKGROUND],
      ["mask-image", MASK],
    ] as const) {
      if (read(image) === "none") continue;
      add(image, embedded(read(image)));
      for (const name of names) if (read(name) !== initial.get(name)) add(name, read(name));
    }
    if (read("outline-style") !== "none" && read("outline-width") !== "0px") {
      add("outline", `${read("outline-width")} ${read("outline-style")} ${read("outline-color")}`);
      add("outline-offset", read("outline-offset"));
    }
    if (read("text-decoration-line") !== "none")
      add("text-decoration", `${read("text-decoration-line")} ${read("text-decoration-style")} ${read("text-decoration-color")}`);
    return rules;
  };

  const write = ({ tag, rules, attributes, content }: { readonly tag: string; readonly rules: ReadonlyArray<string>; readonly attributes: string; readonly content: string }) =>
    `<${tag}${attributes}${rules.length === 0 ? "" : ` style="${escapeAttribute(rules.join(";"))}"`}>${content}</${tag}>`;

  const drawText = (text: Text, around: Around): string => {
    const range = new Range();
    range.selectNodeContents(text);
    if (range.getClientRects().length === 0) return "";
    const isKept = Option.exists(Option.fromUndefinedOr(around.inherited.get("white-space")), (value) => /^(pre|break-spaces)/.test(value));
    return escapeText(isKept ? text.data : text.data.replace(/[ \t\r\n]+/g, " "));
  };

  const drawPseudo = (element: Element, pseudo: "::before" | "::after", around: Around): string => {
    const style = getComputedStyle(element, pseudo);
    const { content, display } = style;
    if (content === "none" || content === "normal" || content === "" || display === "none" || style.visibility !== "visible" || style.opacity === "0") return "";
    const text = Array.from(content.matchAll(/"((?:[^"\\]|\\.)*)"/g), ([, part = ""]) => part.replaceAll(/\\(.)/g, "$1")).join("");
    if (/counter|attr\(|url\(/.test(content)) warn(`a ${pseudo} with ${content.slice(0, 40)} isn't drawn whole`);
    const isPainted =
      text !== "" ||
      inRgb(style.backgroundColor) !== "rgba(0, 0, 0, 0)" ||
      style.backgroundImage !== "none" ||
      style.boxShadow !== "none" ||
      style.outlineStyle !== "none" ||
      SIDES.some((side) => style.getPropertyValue(`border-${side}-style`) !== "none" && style.getPropertyValue(`border-${side}-width`) !== "0px");
    if (!isPainted && ["absolute", "fixed"].includes(style.position)) return "";
    const inherited = inheritedOf(style, text !== "");
    return write({
      tag: display.startsWith("inline") ? "span" : "div",
      rules: [...rulesOf({ style, around, sized: false, changes: {} }), ...changedFrom(around.inherited, inherited)],
      attributes: "",
      content: escapeText(text),
    });
  };

  /** A shape's own attributes and paint, and everything in it. */
  const drawShape = (shape: Element, around: Values): string => {
    const tag = shape.tagName;
    if (["title", "desc", "style", "script", "metadata"].includes(tag)) return "";
    if (tag === "foreignObject" || tag === "use") {
      warn(`an SVG ${tag} is left out`);
      return "";
    }
    const style = getComputedStyle(shape);
    if (style.display === "none" || style.visibility !== "visible") return "";
    const paint = new Map([...PAINT.keys()].map((name) => [name, inRgb(style.getPropertyValue(name))]));
    const kept = Array.from(shape.attributes).filter(
      ({ name }) => !["class", "style", "role", "tabindex", "opacity", "font-family", "font-size", "font-weight"].includes(name) && !PAINT.has(name) && !/^(aria-|data-|on)/.test(name),
    );
    const attributes = [
      ...kept.map(({ name, value }) => [name, value] as const),
      ...[...paint].filter(([name, value]) => around.get(name) !== value),
      ...(style.opacity === "1" ? [] : [["opacity", style.opacity] as const]),
      ...(tag === "text" ? FONT.map((name) => [name, style.getPropertyValue(name)] as const) : []),
    ];
    return `<${tag}${attributes.map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join("")}>${drawShapes(shape, paint)}</${tag}>`;
  };
  const drawShapes = (parent: Element, around: Values): string =>
    Array.from(parent.childNodes, (node) =>
      node instanceof Text ? escapeText(node.data.replace(/\s+/g, " ")) : node instanceof SVGElement ? drawShape(node, around) : "",
    ).join("");

  const nodesOf = (element: Element): ReadonlyArray<Node> => {
    if (element.shadowRoot instanceof ShadowRoot) return Array.from(element.shadowRoot.childNodes);
    if (element instanceof HTMLSlotElement) {
      const assigned = element.assignedNodes({ flatten: true });
      return assigned.length > 0 ? assigned : Array.from(element.childNodes);
    }
    const nodes = Array.from(element.childNodes);
    if (element instanceof HTMLDetailsElement && !element.open) return nodes.filter((node) => node instanceof Element && node.tagName === "SUMMARY");
    return nodes;
  };
  const drawNodes = (element: Element, around: Around): string =>
    nodesOf(element)
      .map((node) => (node instanceof Text ? drawText(node, around) : node instanceof Element ? drawElement(node, around) : ""))
      .join("");

  /** What a text box shows: what is typed in it, else its placeholder in the placeholder's color. */
  const drawTyped = (box: HTMLInputElement | HTMLTextAreaElement): string => {
    // The value of a checkbox or a slider isn't text it shows.
    const value = ["checkbox", "radio", "range", "color", "file"].includes(box.type) ? "" : box.value;
    const isEmpty = value === "";
    const typed = box.type === "password" ? "•".repeat(value.length) : value;
    const placeholder = getComputedStyle(box, "::placeholder");
    return write({
      tag: "div",
      rules: [
        "flex:1",
        "min-width:0",
        `white-space:${box instanceof HTMLTextAreaElement ? "pre-wrap" : "pre"}`,
        ...(isEmpty ? [`color:${inRgb(placeholder.color)}`, ...(placeholder.opacity === "1" ? [] : [`opacity:${placeholder.opacity}`])] : []),
      ],
      attributes: "",
      content: escapeText(isEmpty ? box.placeholder : typed),
    });
  };

  const drawElement = (element: Element, around: Around): string => {
    if (SKIPPED.has(element.tagName)) return "";
    const style = getComputedStyle(element);
    const { display, position } = style;
    if (display === "none") return "";
    if (element instanceof HTMLBRElement) return "<br>";
    if (display === "contents") return drawNodes(element, around);
    if (UNDRAWN.has(element.tagName)) warn(`a ${element.tagName.toLowerCase()} isn't drawn`);

    const isOut = position === "absolute" || position === "fixed";
    const bounds = element.getBoundingClientRect();
    const isFixed = position === "fixed";
    const seen: Edges = isFixed ? windowEdges : around.clip;
    const cuts = style.overflowX !== "visible" && style.overflowY !== "visible";
    const isHidden =
      style.opacity === "0" ||
      (style.visibility !== "visible" && !everyElement(element).some((inner) => getComputedStyle(inner).visibility === "visible")) ||
      // Text only a screen reader gets.
      (isOut && cuts && (bounds.width <= 1 || bounds.height <= 1)) ||
      (!touches(bounds, seen) && !everyElement(element).some((inner) => touches(inner.getBoundingClientRect(), seen)));
    if (isHidden) {
      if (isOut || display === "inline") return "";
      const margins = shorthand(SIDES.map((side) => style.getPropertyValue(`margin-${side}`)));
      return `<div style="flex:none;width:${bounds.width}px;height:${bounds.height}px;margin:${margins}"></div>`;
    }

    // Fixed to the window, so to the page, whatever it was written in.
    const place: Around = isFixed ? { ...outermost, inherited: around.inherited } : around;
    const changes: Record<string, string> = isFixed
      ? { position: "absolute", left: `${bounds.left}px`, top: `${bounds.top}px`, transform: "none", ...Object.fromEntries(SIDES.map((side) => [`margin-${side}`, "0px"])) }
      : {};
    const finish = (html: string): string => {
      if (!isFixed) return html;
      fixed.push(html);
      return "";
    };
    /** A fixed element leaves what it inherited from behind, so it says all of it. */
    const outside: Values = isFixed ? new Map() : around.inherited;
    const label = Option.match(
      Option.filter(Option.fromNullOr(element.getAttribute("aria-label")), (text) => text !== ""),
      { onNone: () => "", onSome: (text) => ` aria-label="${escapeAttribute(text)}"` },
    );

    if (element instanceof SVGSVGElement) {
      const paint = new Map([...PAINT.keys()].map((name) => [name, inRgb(style.getPropertyValue(name))]));
      const kept = ["viewBox", "preserveAspectRatio"].flatMap((name) =>
        Option.toArray(Option.map(Option.fromNullOr(element.getAttribute(name)), (value) => ` ${name}="${escapeAttribute(value)}"`)),
      );
      const painted = [...paint].filter(([name, value]) => PAINT.get(name) !== value).map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`);
      return finish(
        write({
          tag: "svg",
          rules: rulesOf({ style, around: place, sized: true, changes }),
          attributes: ` xmlns="http://www.w3.org/2000/svg"${kept.join("")}${painted.join("")}${label}`,
          content: drawShapes(element, paint),
        }),
      );
    }
    if (element instanceof HTMLImageElement || element instanceof HTMLCanvasElement) {
      const source = element instanceof HTMLImageElement ? pictureOf(element.currentSrc) : element.toDataURL("image/png");
      const rules = rulesOf({ style, around: place, sized: true, changes });
      return finish(`<img alt="${escapeAttribute(element.getAttribute("alt") ?? "")}" src="${escapeAttribute(source)}"${label} style="${escapeAttribute(rules.join(";"))}">`);
    }

    const holdsText = nodesOf(element).some((node) => node instanceof Text && node.data.trim() !== "");
    const inherited = inheritedOf(style, holdsText && isOneLine(element));
    const inner: Around = {
      inherited,
      display,
      wraps: /flex/.test(display) && style.flexWrap !== "nowrap",
      scrolled: { x: element.scrollLeft, y: element.scrollTop },
      clip: cuts ? within(bounds, seen) : seen,
    };
    const tag = display.startsWith("inline") ? "span" : "div";
    const own = (more: Readonly<Record<string, string>>) => [...rulesOf({ style, around: place, sized: false, changes: { ...changes, ...more } }), ...changedFrom(outside, inherited)];

    if (isTextBox(element)) {
      const isTall = element instanceof HTMLTextAreaElement;
      const more = { display: tag === "span" ? "inline-flex" : "flex", "align-items": isTall ? "flex-start" : "center", "overflow-x": "hidden", "overflow-y": "hidden" };
      return finish(write({ tag, rules: own(more), attributes: label, content: drawTyped(element) }));
    }
    if (element instanceof HTMLSelectElement) {
      const chosen = Array.from(element.selectedOptions, (option) => option.label).join(", ");
      const arrow = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 6" fill="none" stroke="${inRgb(style.color)}" stroke-width="1.5" style="width:10px;height:6px;flex:none;margin-left:6px"><path d="M1 1l4 4 4-4"></path></svg>`;
      const more = { display: tag === "span" ? "inline-flex" : "flex", "align-items": "center", "justify-content": "space-between" };
      return finish(write({ tag, rules: own(more), attributes: label, content: `<span style="white-space:nowrap">${escapeText(chosen)}</span>${arrow}` }));
    }
    const content = () => `${drawPseudo(element, "::before", inner)}${drawNodes(element, inner)}${drawPseudo(element, "::after", inner)}`;
    if (element instanceof HTMLButtonElement && !/flex|grid/.test(display)) {
      // A browser centers a button's content from top to bottom; a plain element doesn't.
      const more = { display: tag === "span" ? "inline-flex" : "flex", "flex-direction": "column", "justify-content": "center" };
      return finish(write({ tag, rules: own(more), attributes: label, content: `<div>${content()}</div>` }));
    }
    const isMarked = element.tagName === "SUMMARY" && display === "list-item";
    const marker = isMarked ? (element.parentElement instanceof HTMLDetailsElement && element.parentElement.open ? "▾ " : "▸ ") : "";
    return finish(write({ tag, rules: own({}), attributes: label, content: marker + content() }));
  };

  const windowEdges: Edges = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const bodyStyle = getComputedStyle(document.body);
  const inherited = inheritedOf(bodyStyle, false);
  const outermost: Around = { inherited, display: "block", wraps: false, scrolled: { x: 0, y: 0 }, clip: windowEdges };
  const content = drawNodes(document.body, { ...outermost, display: bodyStyle.display });
  const background =
    everyElement(document)
      .filter((element) => element.contains(document.elementFromPoint(1, innerHeight - 1)))
      .map((element) => inRgb(getComputedStyle(element).backgroundColor))
      .filter((color) => color !== "rgba(0, 0, 0, 0)")
      .at(-1) ?? "rgb(18, 18, 18)";
  const page = [
    ...(bodyStyle.display === "flex" ? ["display:flex", `flex-direction:${bodyStyle.flexDirection}`] : []),
    "position:relative",
    `width:${innerWidth}px`,
    `height:${innerHeight}px`,
    "overflow:hidden",
    `background-color:${background}`,
    ...[...inherited].map(([name, value]) => `${name}:${value}`),
  ];
  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<meta name="viewport" content="width=${innerWidth}"><title>${escapeText(title)}</title></head>`,
    `<body style="margin:0;width:${innerWidth}px;background-color:${background}">`,
    write({ tag: "div", rules: page, attributes: ` aria-label="${escapeAttribute(title)}"`, content: content + fixed.join("") }),
    "</body></html>\n",
  ].join("");
  return { html, warnings: [...warnings] };
}

/** How much of the page its outermost scroller hides below the window. A diagram keeps its own height. */
function hiddenHeight(): number {
  const scrollers = Array.from(document.querySelectorAll("div")).filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowY));
  const outermost = scrollers.filter((element) => !scrollers.some((other) => other !== element && other.contains(element)));
  return Math.ceil(Math.max(0, ...outermost.map((element) => element.scrollHeight - element.clientHeight)));
}

/** Ends every movement and leaves the field in use, so the picture and the export show the same moment. */
function holdStill(): void {
  for (const animation of document.getAnimations()) {
    const isEndless = Option.exists(Option.fromNullOr(animation.effect), (effect) => effect.getComputedTiming().endTime === Infinity);
    if (isEndless) animation.cancel();
    else animation.finish();
  }
  let maybeActive = Option.fromNullOr(document.activeElement);
  while (Option.isSome(maybeActive) && maybeActive.value.shadowRoot instanceof ShadowRoot && maybeActive.value.shadowRoot.activeElement instanceof Element)
    maybeActive = Option.some(maybeActive.value.shadowRoot.activeElement);
  if (Option.isSome(maybeActive) && maybeActive.value instanceof HTMLElement) maybeActive.value.blur();
}

const screenExport = { exportPage, hiddenHeight, holdStill };
declare global {
  interface Window {
    readonly screenExport: typeof screenExport;
  }
}
Object.assign(window, { screenExport });
