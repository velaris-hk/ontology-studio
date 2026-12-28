// Localize at the React host boundary. Component props, event handlers, IDs,
// field values and API payloads remain in the original application domain.
import { Fragment, jsx as create, jsxs as createMany } from 'react/jsx-runtime'
import { english, language } from './locale.ts'

export { Fragment }
const readable = ['title', 'aria-label', 'aria-description', 'aria-valuetext', 'alt', 'placeholder', 'label']

function localizeChild(child: unknown): unknown {
  if (typeof child === 'string') return english(child)
  if (Array.isArray(child)) return child.map(localizeChild)
  return child
}

function localized(factory: typeof create): typeof create {
  return (type, props, key) => {
    if (language() !== 'en' || (typeof type !== 'string' && type !== Fragment) || !props)
      return factory(type, props, key)
    const attrs = props as Record<string, unknown>
    if (attrs.translate === 'no') return factory(type, props, key)
    const view = { ...attrs }
    for (const name of readable) {
      const value = attrs[name]
      if (typeof value === 'string') view[name] = english(value)
    }
    if (type !== 'textarea' && 'children' in attrs) {
      // An option without a value normally submits its unmodified label.
      if (type === 'option' && attrs.value == null && typeof attrs.children === 'string')
        view.value = attrs.children
      view.children = localizeChild(attrs.children)
    }
    return factory(type, view, key)
  }
}

export const jsx = localized(create)
export const jsxs = localized(createMany)
