import type { Root } from "mdast";
import { visit } from "unist-util-visit";
import { unescapeMarkdownEscapesInTex } from "./markdown-math-delimiters.js";

const BACKSLASH = 92;
const OPEN_PAREN = 40;
const CLOSE_PAREN = 41;

type Code = number | null;
type State = (code: Code) => State | undefined;

interface MathEffects {
  enter: (type: "mathText" | "mathTextSequence" | "mathTextData") => unknown;
  exit: (type: "mathText" | "mathTextSequence" | "mathTextData") => unknown;
  consume: (code: Code) => void;
  check: (
    construct: { tokenize: Tokenizer; partial: boolean },
    ok: State,
    nok: State,
  ) => State;
}

type Tokenizer = (effects: MathEffects, ok: State, nok: State) => State;

const texParenClose = {
  name: "texParenMathClose",
  partial: true,
  tokenize(effects: MathEffects, ok: State, nok: State): State {
    return start;

    function start(code: Code): State | undefined {
      if (code !== BACKSLASH) return nok(code);
      effects.consume(code);
      return close;
    }

    function close(code: Code): State | undefined {
      if (code !== CLOSE_PAREN) return nok(code);
      effects.consume(code);
      return ok;
    }
  },
};

function tokenizeTexParenMath(
  effects: MathEffects,
  ok: State,
  nok: State,
): State {
  return start;

  function start(code: Code): State | undefined {
    effects.enter("mathText");
    effects.enter("mathTextSequence");
    effects.consume(code);
    return open;
  }

  function open(code: Code): State | undefined {
    if (code !== OPEN_PAREN) return nok(code);
    effects.consume(code);
    effects.exit("mathTextSequence");
    effects.enter("mathTextData");
    return body;
  }

  function body(code: Code): State | undefined {
    if (code === null) return nok(code);
    return effects.check(texParenClose, close, asData)(code);
  }

  function asData(code: Code): State | undefined {
    effects.consume(code);
    return body;
  }

  function close(code: Code): State | undefined {
    effects.exit("mathTextData");
    effects.enter("mathTextSequence");
    effects.consume(code);
    return finish;
  }

  function finish(code: Code): State | undefined {
    effects.consume(code);
    effects.exit("mathTextSequence");
    effects.exit("mathText");
    return ok;
  }
}

export const remarkUnescapeMarkdownInMath: import("unified").Plugin<[], Root> =
  function () {
    return (tree) => {
      visit(tree, (node) => {
        if (
          (node.type === "inlineMath" || node.type === "math") &&
          "value" in node &&
          typeof node.value === "string"
        ) {
          node.value = unescapeMarkdownEscapesInTex(node.value);
        }
      });
    };
  };

export const remarkTexParenMath: import("unified").Plugin = function () {
  const data = this.data();
  const micromarkExtensions =
    data.micromarkExtensions || (data.micromarkExtensions = []);
  micromarkExtensions.push({
    text: {
      [BACKSLASH]: { name: "texParenMath", tokenize: tokenizeTexParenMath },
    },
  } as unknown as (typeof micromarkExtensions)[number]);
};
