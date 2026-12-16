/** What an event carries: JSON, with `undefined` for a property that has nothing to say. */
export type Value =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly Value[]
  | { readonly [key: string]: Value };

export type Properties = Readonly<Record<string, Value>>;

/** The properties with every `undefined` left out, so an event carries only what it knows. */
export function defined(properties: Properties): Record<string, Value> {
  return Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== undefined));
}
