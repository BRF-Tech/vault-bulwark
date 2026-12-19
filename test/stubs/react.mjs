export function createElement(type, props, ...children) {
  return { type, props: { ...(props || {}), children } };
}
export function useState(initial) {
  return [typeof initial === 'function' ? initial() : initial, () => {}];
}
export function useEffect() {}
export function useRef(value) {
  return { current: value };
}
export function useCallback(fn) {
  return fn;
}
export default { createElement, useState, useEffect, useRef, useCallback };
