/**
 * Bundle root of ZhanJH的插件包.
 *
 * This package is a container: every feature lives in its own subpackage under
 * plugins/. The root has no Loader row and no dsh.client declaration by design.
 * The empty apply() exists only so tooling that resolves the package root gets
 * a valid Cordis plugin module.
 */
export function apply() {}
