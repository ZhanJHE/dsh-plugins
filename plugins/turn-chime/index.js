/**
 * Host half of the turn-chime bundle. It owns no Host behaviour: the chime and the
 * desktop notification live in the Client module, which watches the current
 * Session's running flag and reacts to the running -> idle edge.
 */
export function apply() {}
