/** A Go Proxy needs private bindings whether it lives in the middleware or a separate Worker.
 * Earlier readers must refuse a deployment before dropping those instructions.
 */
export const GO_PROXY_BUNDLE_VERSION = 13;
export const GO_PROXY_SPLIT_BUNDLE_VERSION = 14;

export function isGoProxyBundleVersion(version: number): boolean {
  return version === GO_PROXY_BUNDLE_VERSION || version === GO_PROXY_SPLIT_BUNDLE_VERSION;
}
