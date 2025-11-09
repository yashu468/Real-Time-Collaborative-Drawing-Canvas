# Collaborative Drawing Application

A real-time multi-user drawing application where multiple people can draw simultaneously on the same canvas with full synchronization.

## Features

### Core Drawing
- **Brush Tool** - Draw with customizable colors and stroke width
- **Eraser Tool** - Non-destructive erasing
- **Color Picker** - Full RGB color selection
- **Stroke Width Control** - 1-50px adjustable brush size

### Real-Time Collaboration
- **Live Drawing Sync** - See strokes appear as other users draw (not after)
- **Remote Cursor Indicators** - View where other users are drawing
- **User Presence** - See who's online with their assigned colors
- **User Join/Leave Notifications** - Get notified when users connect/disconnect

### Undo/Redo System
- **Global Undo/Redo** - Works across all users
- **Keyboard Shortcuts** - Ctrl+Z (Undo), Ctrl+Shift+Z or Ctrl+Y (Redo)
- **Button Controls** - Visual indicators for available actions
- **Action Notifications** - See who triggered undo/redo

### Conflict Resolution
- **Operation Deduplication** - Prevents duplicate strokes from network retransmission
- **Timestamp-Based Ordering** - Ensures consistent state across all clients
- **Global State Synchronization** - New users get full drawing history on join

## Technical Stack

### Frontend
- **Vanilla JavaScript/TypeScript** - No frameworks
- **HTML5 Canvas API** - Raw drawing operations
- **WebSocket** - Real-time bidirectional communication
- **No External Drawing Libraries** - All canvas operations implemented from scratch

### Backend
- **Node.js** - JavaScript runtime
- **Express** - HTTP server
- **ws** - WebSocket library
- **Single-threaded Event Loop** - Efficient message handling

## Architecture

### Message Flow
\`\`\`
Client Draw Action
    ↓
Send to Server
    ↓
Server Validates & Deduplicates
    ↓
Broadcast to All Clients
    ↓
Local Canvas Redraw
\`\`\`

### Global State Management
- **Operation History** - All drawing operations stored in order
- **Undo/Redo Stack** - Tracks visible vs hidden operations
- **User Sessions** - Each user tracked with presence info
- **Cursor Positions** - Real-time cursor tracking per user

## Setup & Installation

### Prerequisites
- Node.js 16+
- npm or yarn

### Installation
\`\`\`bash
# Install dependencies
npm install

# Start development server
npm run dev

# Start production server
npm start
\`\`\`

The app will be available at `http://localhost:3000`

## Usage

### Drawing
1. Select **Brush** or **Eraser** tool
2. Choose a color using the color picker
3. Adjust stroke width with the slider
4. Draw on the canvas

### Collaboration
- Your user ID displays in the header
- See connected users in the right sidebar
- Remote cursors show other users' drawing positions
- Users appear with their assigned colors

### Undo/Redo
- Click **Undo** or press **Ctrl+Z**
- Click **Redo** or press **Ctrl+Shift+Z**
- Works globally - affects everyone's view

### Clear Canvas
- Click **Clear** to remove all drawings
- Requires confirmation to prevent accidents

## API Protocol

### WebSocket Messages

#### Client → Server

**Draw Operation**
\`\`\`json
{
  "type": "draw",
  "startX": 100,
  "startY": 100,
  "endX": 150,
  "endY": 150,
  "color": "#000000",
  "width": 3,
  "isEraser": false
}
\`\`\`

**Cursor Update**
\`\`\`json
{
  "type": "cursor",
  "x": 100,
  "y": 100,
  "isDrawing": true
}
\`\`\`

**Undo**
\`\`\`json
{
  "type": "undo"
}
\`\`\`

**Redo**
\`\`\`json
{
  "type": "redo"
}
\`\`\`

#### Server → Client

**Initialize Client**
\`\`\`json
{
  "type": "init",
  "userId": 1,
  "color": "#FF6B6B",
  "operations": [...],
  "users": [...],
  "undoRedoState": {
    "canUndo": true,
    "canRedo": false
  }
}
\`\`\`

**Draw Event**
\`\`\`json
{
  "type": "draw",
  "operationId": "1-1234567890",
  "userId": 1,
  "userColor": "#FF6B6B",
  "startX": 100,
  "startY": 100,
  "endX": 150,
  "endY": 150,
  "color": "#000000",
  "width": 3,
  "isEraser": false,
  "undoRedoState": {...}
}
\`\`\`

**Redraw (After Undo/Redo)**
\`\`\`json
{
  "type": "redraw",
  "operations": [...],
  "undoRedoState": {...},
  "undoByUserId": 1
}
\`\`\`

## Performance Considerations

### Optimization Strategies
- **Operation Deduplication** - Network retransmissions don't duplicate strokes
- **Limited History Size** - 1000 operations max to prevent memory overflow
- **Cursor Throttling** - 30-second presence heartbeat
- **Activity Timeouts** - Cursors hide after 3 seconds of inactivity

### Scalability
- **Broadcast Model** - Each message goes to all connected users
- **Single Server** - Works well for small groups (100s of users)
- **WebSocket Efficiency** - Persistent connections avoid HTTP overhead

## Known Limitations

1. **Single Server Only** - No horizontal scaling without significant refactoring
2. **No Persistence** - Drawings lost when server restarts
3. **No User Accounts** - Anonymous sessions only
4. **No Permissions** - All users have equal privileges
5. **No Drawing Redo After Clear** - Clearing is permanent

## Future Enhancements

- [ ] Database persistence with PostgreSQL
- [ ] User authentication and accounts
- [ ] Drawing snapshots/export
- [ ] Layer support
- [ ] Text tool
- [ ] Shapes (rectangles, circles)
- [ ] Brush presets
- [ ] Drawing history timeline
- [ ] Server clustering with Redis pub/sub
- [ ] Mobile app with React Native

## Contributing

This is a demonstration project. Feel free to fork and extend with your own features.

## License

MIT
