function _selector_(state) {
  return {
    products: state.products,
    quantity: state.quantity,
  };
}

function Price({ productId }) {
  const state = store.useShallowSnapshot(_selector_);
  const item = state.products[productId];
  return item.price * state.quantity;
}

function Lookup({ key }) {
  const state = store.useSnapshot();
  return state[key];
}

function ResolveKey() {
  const state = store.useSnapshot();
  const values = {
    active: 'Enabled',
    inactive: 'Disabled',
  };
  return values[state];
}
