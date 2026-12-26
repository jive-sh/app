import { Option, pipe } from "effect";
import { orAbsent } from "./absent";

/** As much of a browser's document as React needs to draw into, so tests read what a page shows without a browser. */

const ELEMENT = 1;
const TEXT = 3;
const DOCUMENT = 9;

export class FakeNode {
  maybeParent = Option.none<FakeElement>();
  /** React keeps the text of a text node here. */
  nodeValue = "";
  constructor(
    readonly nodeName: string,
    readonly nodeType: number,
    readonly ownerDocument: object,
  ) {}
  get parentNode(): unknown {
    return orAbsent(this.maybeParent);
  }
  get nextSibling(): unknown {
    return orAbsent(
      Option.flatMap(this.maybeParent, ({ childNodes }) => {
        const [, maybeNext = Option.none()] = childNodes.slice(childNodes.indexOf(this)).map((node) => Option.some(node));
        return maybeNext;
      }),
    );
  }
  get textContent(): string {
    return this.nodeValue;
  }
  set textContent(text: string) {
    this.nodeValue = text;
  }
}

export class FakeElement extends FakeNode {
  readonly childNodes: Array<FakeNode> = [];
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly style = {};
  readonly attributes = new Map<string, string>();
  /** What its component was last drawn with. */
  props: Readonly<Record<string, unknown>> = {};
  get tagName(): string {
    return this.nodeName;
  }
  get firstChild(): unknown {
    return orAbsent(Option.fromUndefinedOr(this.childNodes[0]));
  }
  get lastChild(): unknown {
    return orAbsent(Option.fromUndefinedOr(this.childNodes.at(-1)));
  }
  override get textContent(): string {
    return this.childNodes.map(({ textContent }) => textContent).join("");
  }
  override set textContent(text: string) {
    for (const child of this.childNodes.splice(0)) child.maybeParent = Option.none();
    if (text !== "") this.appendChild(createText(text, this.ownerDocument));
  }
  appendChild<Node extends FakeNode>(node: Node): Node {
    leaveParent(node);
    this.childNodes.push(node);
    node.maybeParent = Option.some(this);
    return node;
  }
  insertBefore<Node extends FakeNode>(node: Node, before: FakeNode): Node {
    leaveParent(node);
    this.childNodes.splice(this.childNodes.indexOf(before), 0, node);
    node.maybeParent = Option.some(this);
    return node;
  }
  removeChild<Node extends FakeNode>(node: Node): Node {
    leaveParent(node);
    return node;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

function leaveParent(node: FakeNode): void {
  pipe(
    node.maybeParent,
    Option.map(({ childNodes }) => childNodes.splice(childNodes.indexOf(node), 1)),
  );
  node.maybeParent = Option.none();
}

function createText(text: string, ownerDocument: object): FakeNode {
  const node = new FakeNode("#text", TEXT, ownerDocument);
  node.nodeValue = text;
  return node;
}

/** A document with one empty element to draw into. */
export function createContainer(): FakeElement {
  const document = {
    nodeType: DOCUMENT,
    nodeName: "#document",
    createElement: (name: string) => new FakeElement(name, ELEMENT, document),
    createTextNode: (text: string) => createText(text, document),
    addEventListener() {},
    removeEventListener() {},
    get defaultView(): object {
      return { document, HTMLIFrameElement: class {} };
    },
    get activeElement(): FakeElement {
      return body;
    },
    get documentElement(): FakeElement {
      return body;
    },
  };
  const body = new FakeElement("BODY", ELEMENT, document);
  return body.appendChild(new FakeElement("DIV", ELEMENT, document));
}

/** React's own functions take a browser's element. */
export const isElement = (node: unknown): node is Element => node instanceof FakeElement;
