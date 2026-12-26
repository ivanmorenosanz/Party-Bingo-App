import CreatePage from '../create/CreatePage';

/**
 * Legacy /create-room route wrapper.
 * Renders the unified Creator Studio on the Live Party Room tab.
 */
export default function CreateRoomPage() {
    return <CreatePage defaultTab="room" />;
}
