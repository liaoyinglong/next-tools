function _selector_(state) {
  return {
    user: state.user,
  };
}

function UserCard({ showProfile }) {
  const state = store.useShallowSnapshot(_selector_);
  if (!showProfile) return null;
  return state.user && state.user.profile.name;
}

function _selector_2(state) {
  return {
    user: state.user,
  };
}

function UserName({ enabled }) {
  const state = store.useShallowSnapshot(_selector_2);
  return enabled ? state.user.name : 'Guest';
}

function _selector_3(state) {
  return {
    'user.profile.name': state.user?.profile?.name,
  };
}

function MaybeName() {
  const state = store.useShallowSnapshot(_selector_3);
  return state['user.profile.name'];
}

function _selector_4(state) {
  return {
    user: state.user,
  };
}

function DeferredButton({ enabled }) {
  const state = store.useShallowSnapshot(_selector_4);
  const readName = () => enabled && state.user.name;
  return <button onClick={readName}>Show name</button>;
}

function _selector_5(state) {
  return {
    'account.name': state.account.name,
    'stats.total': state.stats.total,
  };
}

function SafeSummary() {
  const state = store.useShallowSnapshot(_selector_5);
  return (
    <span>
      {state['account.name']}: {state['stats.total']}
    </span>
  );
}
