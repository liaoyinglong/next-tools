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

function SafeSummary() {
  const {
    name,
    stats: { count },
  } = store.useSnapshot();
  return (
    <span>
      {name}: {count}
    </span>
  );
}
