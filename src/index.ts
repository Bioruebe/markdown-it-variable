import type MarkdownItConstructor from "markdown-it";
import type { Renderer, StateBlock, StateInline, Token } from "markdown-it";

// Derived from the default export to support both markdown-it 15's own types and @types/markdown-it 14,
// which have no common way to import the instance type
type MarkdownIt = InstanceType<typeof MarkdownItConstructor>;

type Variable = { tokens: Token[]; refs: boolean };
type VariableEnv = { variables?: Record<string, Variable> };
type VariableMeta = { name: string };


const MARKER_START = 0x7B;
const MARKER_END = 0x7D;

function parseVariableDef(state: StateBlock, startLine: number, _endLine: number, silent: boolean) {
	let start = state.bMarks[startLine] + state.tShift[startLine];
	let max = state.eMarks[startLine];

	// {{> var Test }}
	// ^^^ Require opening markers
	if (state.src.charCodeAt(start) !== MARKER_START) return false;
	if (state.src.charCodeAt(start + 1) !== MARKER_START) return false;
	if (state.src.charCodeAt(start + 2) !== 0x3E/* > */) return false;
	let pos = start + 3;

	// {{> var Test }}
	//    ^ Skip whitespace
	pos = skipWhitespace(state, pos, max);
	if (pos >= max) return false;

	// {{> var Test }}
	//     ^^^ Parse variable name
	let variableStart = pos;
	for (; pos < max; pos++) {
		let code = state.src.charCodeAt(pos);
		if (state.md.utils.isSpace(code)) break;
		if (!isAlphaNumeric(code)) return false; // Invalid variable name
	}
	let variableEnd = pos;
	if (pos >= max || variableStart == variableEnd) return false;

	// {{> var Test }}
	//        ^ Skip whitespace
	pos = skipWhitespace(state, pos, max);
	if (pos >= max) return false;

	// console.log("Variable", state.src.slice(variableStart, variableEnd));

	// {{> var Test }}
	//         ^^^^ Parse variable content
	let contentStart = pos;
	for (; pos < max; pos++) {
		let code = state.src.charCodeAt(pos);
		if (code === MARKER_END && state.src.charCodeAt(pos + 1) === MARKER_END) break;
	}
	let contentEnd = pos;
	if (pos >= max || contentStart == contentEnd) return false;

	let variableContent = state.src.slice(contentStart, contentEnd).trim();
	if (variableContent.length < 1) return false;

	// console.log("Content", state.src.slice(contentStart, contentEnd));

	pos += 2;
	let variableName = state.md.utils.unescapeAll(state.src.slice(variableStart, variableEnd));
	const env = state.env as VariableEnv;
	if (env.variables && env.variables[variableName]) return false; // Variable already defined

	if (!silent) {
		if (!env.variables) env.variables = {};

		const children: Token[] = [];
		state.md.inline.parse(variableContent, state.md, state.env, children);

		env.variables[variableName] = {
			tokens: children,
			refs: false
		};

		let token = new state.Token("variable_definition", "", 0);
		token.block = true;
		token.meta = { name: variableName };
		token.markup = state.md.utils.escapeHtml(state.src.slice(start, pos));
		state.tokens.push(token);
	}

	state.line = startLine + 1;
	return true;
}

function parseVariableRef(state: StateInline, silent: boolean) {
	let start = state.pos;
	let max = state.posMax;

	// {{ var }}
	// ^^ Require opening markers
	const variables = (state.env as VariableEnv).variables;
	if (!variables) return false;
	if (state.src.charCodeAt(start) !== MARKER_START) return false;
	if (state.src.charCodeAt(start + 1) !== MARKER_START) return false;
	let pos = start + 2;

	// {{ var }}
	//   ^ Skip whitespace
	pos = skipWhitespace(state, pos, max);
	if (pos >= max) return false;

	// {{ var }}
	//    ^^^ Parse variable name
	let variableStart = pos;
	for (; pos < max; pos++) {
		let code = state.src.charCodeAt(pos);
		if (state.md.utils.isSpace(code)) break;
		if (code === MARKER_END && state.src.charCodeAt(pos + 1) === MARKER_END) break;
		if (!isAlphaNumeric(code)) return false; // Invalid variable name
	}
	let variableEnd = pos;
	if (pos >= max || variableStart == variableEnd) return false;

	// {{ var }}
	//       ^ Skip whitespace
	pos = skipWhitespace(state, pos, max);
	if (pos >= max) return false;

	// {{ var }}
	//        ^^ Require closing markers
	if (state.src.charCodeAt(pos) !== MARKER_END) return false;
	if (state.src.charCodeAt(pos + 1) !== MARKER_END) return false;

	let variableName = state.src.slice(variableStart, variableEnd);
	if (!variables[variableName]) return false;
	variables[variableName].refs = true;

	if (!silent) {
		let token = state.push("variable", "", 0);
		token.children = variables[variableName].tokens;
	}

	state.pos = pos + 2;
	return true;
}

function skipWhitespace(state: StateBlock | StateInline, pos: number, max: number) {
	for (; pos < max; pos++) {
		let code = state.src.charCodeAt(pos);
		if (!state.md.utils.isSpace(code)) break;
	}

	return pos;
}

function isAlphaNumeric(charCode: number) {
	return (charCode > 47 && charCode < 58) || // Numeric (0-9)
	       (charCode > 64 && charCode < 91) || // Upper alpha (A-Z)
	       (charCode > 96 && charCode < 123); // Lower alpha (a-z)
}

function renderVariable(tokens: Token[], idx: number, options: any, env: any, self: Renderer) {
	return self.renderInline(tokens[idx].children || [], options, env);
}

function renderVariableDefinition(tokens: Token[], idx: number, _options: any, env: any, _self: Renderer) {
	let token = tokens[idx];
	let variable = env.variables[(token.meta as VariableMeta).name];

	return variable && variable.refs > 0? token.content: "<p>" + token.markup + "</p>\n";
}


/**
 * A markdown-it plugin, which allows defining variables.
 *
 * Variables are defined using the following syntax:
 * `{{> variableName variableContent }}`
 * and can then be referenced:
 * `{{ variableName }}`
*/
export default function variablePlugin(md: MarkdownIt) {
	md.renderer.rules.variable = renderVariable;
	md.renderer.rules.variable_definition = renderVariableDefinition;
	md.block.ruler.before("reference", "variables_def", parseVariableDef, { alt: ["paragraph", "reference"] });
	md.inline.ruler.after("image", "variables_ref", parseVariableRef);
};