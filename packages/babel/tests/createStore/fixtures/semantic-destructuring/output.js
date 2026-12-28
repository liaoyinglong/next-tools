function UserCard({ fallbackName, field }) {
  const { name = fallbackName, [field]: value } = store.useSnapshot();
  return (
    <span>
      {name}: {value}
    </span>
  );
}

function Count({ fallback }) {
  const {
    stats: { count = fallback },
  } = store.useSnapshot();
  return count;
}

function _selector_({ name, stats: { count } }) {
  return {
    name,
    stats: {
      count,
    },
  };
}

function SafeSummary() {
  const {
    name,
    stats: { count },
  } = store.useShallowSnapshot(_selector_);
  return (
    <span>
      {name}: {count}
    </span>
  );
}
