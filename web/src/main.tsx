import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes } from 'react-router-dom'
import './index.css'
import Home from './routes/Home'
import NewEvent from './routes/NewEvent'
import Admin from './routes/Admin'
import Join from './routes/Join'
import Reveal from './routes/Reveal'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/new" element={<NewEvent />} />
        <Route path="/admin/:token" element={<Admin />} />
        <Route path="/join/:code" element={<Join />} />
        <Route path="/reveal/:eventId" element={<Reveal />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </HashRouter>
  </StrictMode>,
)
