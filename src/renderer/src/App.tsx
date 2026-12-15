import { useState } from 'react';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import MusicTab from './components/MusicTab';
import MapsTab from './components/MapsTab';
import SettingsTab from './components/SettingsTab';
import { useSpotify } from './hooks/useSpotify';

export type Tab = 'music' | 'maps' | 'settings';

export interface DriveState {
  label: string;
  musicPath: string;
  mapsPath: string | null;
  root: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('music');
  const [drive, setDrive] = useState<DriveState | null>(null);
  const spotify = useSpotify();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <TitleBar />
      <div className="shell">
        <Sidebar activeTab={activeTab} onTabChange={setActiveTab} />
        <main className="content">
          {/* Keep all tabs mounted to preserve state and avoid re-registering IPC listeners */}
          <div style={{ display: activeTab === 'music' ? 'block' : 'none' }}>
            <MusicTab spotify={spotify} drive={drive} onDriveChange={setDrive} />
          </div>
          <div style={{ display: activeTab === 'maps' ? 'block' : 'none' }}>
            <MapsTab drive={drive} onDriveChange={setDrive} />
          </div>
          <div style={{ display: activeTab === 'settings' ? 'block' : 'none' }}>
            <SettingsTab />
          </div>
        </main>
      </div>
    </div>
  );
}
