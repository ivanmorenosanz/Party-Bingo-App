import { useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import AppShell from './components/layout/AppShell';
import PositionsPanel from './components/trading/PositionsPanel';

// Auth pages (rendered inside AppShell with hideChrome)
import WelcomePage from './pages/auth/WelcomePage';
import LoginPage from './pages/auth/LoginPage';
import SignupPage from './pages/auth/SignupPage';

// Markets / home
import HomePage from './pages/home/HomePage';
import BingoDetailPage from './pages/community/BingoDetailPage';

// Rooms / create / gameplay (implemented by workers 4A/4B)
import RoomsPage from './pages/rooms/RoomsPage';
import CreatePage from './pages/create/CreatePage';
import CreateBingoPage from './pages/community/CreateBingoPage';
import CreateRoomPage from './pages/home/CreateRoomPage';
import JoinRoomPage from './pages/home/JoinRoomPage';
import RoomLobbyPage from './pages/gameplay/RoomLobbyPage';
import GameplayPage from './pages/gameplay/GameplayPage';

// Portfolio / leaderboard / profile
import PortfolioPage from './pages/portfolio/PortfolioPage';
import LeaderboardPage from './pages/leaderboard/LeaderboardPage';
import ProfilePage from './pages/profile/ProfilePage';

const AUTH_PATHS = ['/welcome', '/login', '/signup'];

function App() {
    const location = useLocation();
    const [showPositions, setShowPositions] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');

    const isAuthRoute = AUTH_PATHS.includes(location.pathname);

    return (
        <AppShell
            hideChrome={isAuthRoute}
            onOpenPositions={() => setShowPositions(true)}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
        >
            <Routes>
                {/* Auth routes */}
                <Route path="/welcome" element={<WelcomePage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />

                {/* Public markets */}
                <Route
                    path="/"
                    element={
                        <HomePage
                            searchQuery={searchQuery}
                            onSearchChange={setSearchQuery}
                            onResetSearch={() => setSearchQuery('')}
                        />
                    }
                />
                <Route
                    path="/markets"
                    element={
                        <HomePage
                            searchQuery={searchQuery}
                            onSearchChange={setSearchQuery}
                            onResetSearch={() => setSearchQuery('')}
                        />
                    }
                />
                <Route
                    path="/community"
                    element={
                        <HomePage
                            searchQuery={searchQuery}
                            onSearchChange={setSearchQuery}
                            onResetSearch={() => setSearchQuery('')}
                        />
                    }
                />
                <Route path="/market/:id" element={<BingoDetailPage />} />
                <Route path="/community/:id" element={<BingoDetailPage />} />

                {/* Live rooms, creation, gameplay */}
                <Route path="/rooms" element={<RoomsPage />} />
                <Route path="/create" element={<CreatePage />} />
                <Route path="/create-bingo" element={<CreateBingoPage />} />
                <Route path="/create-room" element={<CreateRoomPage />} />
                <Route path="/join-room" element={<JoinRoomPage />} />
                <Route path="/room/:code" element={<RoomLobbyPage />} />
                <Route path="/play/:code" element={<GameplayPage />} />

                {/* Portfolio, leaderboard, profile */}
                <Route path="/portfolio" element={<PortfolioPage />} />
                <Route path="/leaderboard" element={<LeaderboardPage />} />
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="/profile/:userId" element={<ProfilePage />} />

                {/* Legacy routes -> canonical destinations */}
                <Route path="/leagues" element={<Navigate to="/leaderboard" replace />} />
                <Route path="/leagues/:id" element={<Navigate to="/leaderboard" replace />} />
                <Route path="/create-league" element={<Navigate to="/" replace />} />
                <Route path="/shop" element={<Navigate to="/" replace />} />
                <Route path="/marketplace" element={<Navigate to="/" replace />} />
                <Route path="/news" element={<Navigate to="/" replace />} />
                <Route path="/rewards" element={<Navigate to="/" replace />} />

                {/* Fallback */}
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>

            <PositionsPanel isOpen={showPositions} onClose={() => setShowPositions(false)} />
        </AppShell>
    );
}

export default App;
