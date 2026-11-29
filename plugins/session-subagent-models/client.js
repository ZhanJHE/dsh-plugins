/**
 * Client half is intentionally empty: the global model picker lives in the
 * ck-control panel. This module stays registered so the subpackage keeps its
 * client identity and locale namespace.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-session-subagent-models',
  factory() {
    return { apply() {} }
  },
})
