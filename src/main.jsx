import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { ThemeProvider } from './context/ThemeContext'
import { ToastProvider } from './context/ToastContext'
import { AuthProvider } from './context/AuthContext'
import { WalletProvider } from './context/WalletContext'
import { GameProvider } from './context/GameContext'
import { BingoProvider } from './context/BingoContext'
import { PositionsProvider } from './context/PositionsContext'
import ErrorBoundary from './components/debug/ErrorBoundary'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <ErrorBoundary>
            <ThemeProvider>
                <ToastProvider>
                    <AuthProvider>
                        <WalletProvider>
                            <GameProvider>
                                <BingoProvider>
                                    <PositionsProvider>
                                        <BrowserRouter>
                                            <App />
                                        </BrowserRouter>
                                    </PositionsProvider>
                                </BingoProvider>
                            </GameProvider>
                        </WalletProvider>
                    </AuthProvider>
                </ToastProvider>
            </ThemeProvider>
        </ErrorBoundary>
    </React.StrictMode>,
)
