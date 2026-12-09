import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes } from 'react-router-dom'
import './index.css'
import Home from './routes/Home'
import NewEvent from './routes/NewEvent'
import Admin from './routes/Admin'
import Participant from './routes/Participant'
import Reveal from './routes/Reveal'
import Lost from './routes/Lost'
import Mailbox from './routes/Mailbox'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/new" element={<NewEvent />} />
        <Route path="/admin/:token" element={<Admin />} />
        <Route path="/p/:token" element={<Participant />} />
        <Route path="/reveal/:eventId" element={<Reveal />} />
        <Route path="/lost" element={<Lost />} />
        <Route path="/mailbox" element={<Mailbox />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </HashRouter>
  </StrictMode>,
)
