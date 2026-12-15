export default function TitleBar() {
  return (
    <div className="titlebar">
      <div className="titlebar-drag" />
      <span className="titlebar-title">Coros Sync</span>
      <div className="titlebar-controls">
        <button className="ctrl-btn" onClick={() => window.api.minimize()} title="Minimize">
          &#8211;
        </button>
        <button className="ctrl-btn" onClick={() => window.api.maximize()} title="Maximize">
          &#9633;
        </button>
        <button className="ctrl-btn close" onClick={() => window.api.close()} title="Close">
          &#10005;
        </button>
      </div>
    </div>
  );
}
