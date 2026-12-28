function LocalOverride({ override }) {
  let state = store.useSnapshot();
  if (override)
    state = {
      count: 5,
    };
  return state.count;
}

function Increment() {
  const state = store.useSnapshot();
  state.count += 1;
  return state.count;
}

function Reset() {
  const state = store.useSnapshot();
  state.user.name = 'Guest';
  return state.user.name;
}
