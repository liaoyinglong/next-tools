function UserCard({ showProfile }) {
  const state = store.useSnapshot();
  if (!showProfile) return null;
  return state.user && state.user.profile.name;
}

function UserName({ enabled }) {
  const state = store.useSnapshot();
  return enabled ? state.user.name : 'Guest';
}

function MaybeName() {
  const state = store.useSnapshot();
  return state.user?.profile?.name;
}

function DeferredButton({ enabled }) {
  const state = store.useSnapshot();
  const readName = () => enabled && state.user.name;
  return <button onClick={readName}>Show name</button>;
}

function SafeSummary() {
  const state = store.useSnapshot();
  return (
    <span>
      {state.account.name}: {state.stats.total}
    </span>
  );
}
