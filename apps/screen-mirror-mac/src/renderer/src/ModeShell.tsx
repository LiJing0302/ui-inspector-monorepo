import React, { useEffect, useState } from 'react';
import DevelopWorkspace from './components/DevelopWorkspace';
import App from './App';

type Mode = 'choose' | 'verify' | 'develop';

const ModeShell: React.FC = () => {
  const [mode, setMode] = useState<Mode>('choose');
  useEffect(() => { void window.api.design2code.setImportTarget(mode === 'develop' ? 'develop' : 'verify'); }, [mode]);

  return <div className="mode-shell">
    <header className="mode-header"><strong>UI 验收助手</strong>{mode !== 'choose' && <nav aria-label="模式切换">
      <button className={mode === 'verify' ? 'selected' : ''} onClick={() => setMode('verify')}>UI 验收</button>
      <button className={mode === 'develop' ? 'selected' : ''} onClick={() => setMode('develop')}>开发</button>
    </nav>}</header>
    {mode === 'choose' && <main className="mode-chooser"><h1>选择工作模式</h1><div>
      <button onClick={() => setMode('verify')}><strong>UI 验收</strong><span>查看需求并进行设计验收</span></button>
      <button onClick={() => setMode('develop')}><strong>开发</strong><span>从设计稿开始还原页面</span></button>
    </div></main>}
    <div className="mode-content" hidden={mode !== 'verify'}><App /></div>
    <DevelopWorkspace active={mode === 'develop'} />
  </div>;
};
export default ModeShell;
