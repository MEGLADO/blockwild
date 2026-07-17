// gameplay/hotbar.js — compatibility shim. The M4 hotbar grew into the 36-slot
// gameplay/inventory.js in M5; this re-exports it under the old names so M4
// call sites keep working with only import-path changes.

export { Inventory as Hotbar, STACK_CAP } from './inventory.js';
