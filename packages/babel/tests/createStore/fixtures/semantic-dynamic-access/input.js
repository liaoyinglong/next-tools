function Price({ productId }) {
  const state = store.useSnapshot();
  const item = state.products[productId];
  return item.price * state.quantity;
}

function Lookup({ key }) {
  const state = store.useSnapshot();
  return state[key];
}

function ResolveKey() {
  const state = store.useSnapshot();
  const values = { active: 'Enabled', inactive: 'Disabled' };
  return values[state];
}
