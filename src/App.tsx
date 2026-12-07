import { useEffect, useState } from 'react';
import BodyMetricForm from './components/BodyMetricForm';
import BodyMetricList from './components/BodyMetricList';
import WorkoutForm from './components/WorkoutForm';
import WorkoutList from './components/WorkoutList';
import Journal from './components/Journal';
import Settings from './components/Settings';

type Tab = 'body' | 'workout' | 'journal' | 'settings';

function App() {
    const [activeTab, setActiveTab] = useState<Tab>('body');
    const [refreshKey, setRefreshKey] = useState(0);
    const [toast, setToast] = useState<string | null>(null);

    const [upgradeBlocked, setUpgradeBlocked] = useState(false);
    useEffect(() => {
        const blocked = () => setUpgradeBlocked(true);
        const ready = () => setUpgradeBlocked(false);
        window.addEventListener('iron-log-upgrade-blocked', blocked);
        window.addEventListener('iron-log-ready', ready);
        return () => {
            window.removeEventListener('iron-log-upgrade-blocked', blocked);
            window.removeEventListener('iron-log-ready', ready);
        };
    }, []);
    const refresh = () => setRefreshKey((k) => k + 1);

    const showToast = (msg: string) => {
        setToast(msg);
        setTimeout(() => setToast(null), 1500);
    };

    return (
        <>
            <header className="app-header">
                <h1 className="app-title">IRON LOG</h1>
                <p className="app-subtitle">Record. Repeat. Overcome.</p>
            </header>

            <div className="tab-bar">
                <button
                    className={`tab-btn ${activeTab === 'body' ? 'active' : ''}`}
                    onClick={() => setActiveTab('body')}
                >
                    体組成
                </button>
                <button
                    className={`tab-btn ${activeTab === 'workout' ? 'active' : ''}`}
                    onClick={() => setActiveTab('workout')}
                >
                    筋トレ
                </button>
                <button className={`tab-btn ${activeTab === 'journal' ? 'active' : ''}`} onClick={() => setActiveTab('journal')}>
                    生活ログ
                </button>
                <button
                    className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
                    onClick={() => setActiveTab('settings')}
                >
                    設定・同期
                </button>
            </div>

            {upgradeBlocked && <p role="alert">記録を更新するため、ほかのタブで開いている旧版IRON LOGを閉じてください。</p>}
            <div className="tab-content">
                {activeTab === 'body' ? (
                    <>
                        <BodyMetricForm onSaved={() => { refresh(); showToast('記録を保存しました'); }} />
                        <BodyMetricList key={refreshKey} onDeleted={() => { refresh(); showToast('削除しました'); }} />
                    </>
                ) : activeTab === 'workout' ? (
                    <>
                        <WorkoutForm onSaved={() => { refresh(); showToast('記録を保存しました'); }} />
                        <WorkoutList key={refreshKey} onDeleted={() => { refresh(); showToast('削除しました'); }} />
                    </>
                ) : activeTab === 'journal' ? <Journal/> : (
                    <Settings onImported={() => { refresh(); showToast('データをインポートしました'); setActiveTab('workout'); }} />
                )}
            </div>

            {toast && <div className="toast">{toast}</div>}
        </>
    );
}

export default App;
