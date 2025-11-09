import express from "express"
import http from "http"
import { WebSocketServer } from "ws"
import path from "path"
import { fileURLToPath } from "url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const server = http.createServer(app)
const wss = new WebSocketServer({ server })

// Serve static files
app.use(express.static(path.join(__dirname, "public")))

// User management
const users = new Map()
let userIdCounter = 1

// Color palette for users
const colorPalette = ["#FF6B6B", "#4ECDC4", "#45B7D1", "#FFA07A", "#98D8C8", "#F7DC6F", "#BB8FCE", "#85C1E2"]

class DrawingUser {
  constructor(ws, id) {
    this.ws = ws
    this.id = id
    this.color = colorPalette[id % colorPalette.length]
    this.cursorX = 0
    this.cursorY = 0
    this.isDrawing = false
    this.lastOperationTime = 0
    this.connectedAt = Date.now()
    this.lastActivityTime = Date.now()
    this.sessionId = `${id}-${Date.now()}`
  }

  send(data) {
    if (this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(data))
    }
  }

  updateActivity() {
    this.lastActivityTime = Date.now()
  }

  getPresenceInfo() {
    return {
      id: this.id,
      color: this.color,
      cursorX: this.cursorX,
      cursorY: this.cursorY,
      isDrawing: this.isDrawing,
      lastActivityTime: this.lastActivityTime,
      sessionId: this.sessionId,
    }
  }
}

class DrawOperation {
  constructor(userId, timestamp, action) {
    this.userId = userId
    this.timestamp = timestamp
    this.action = action
    this.id = `${userId}-${timestamp}`
  }
}

class UndoRedoManager {
  constructor() {
    this.globalStack = [] // All operations in order
    this.undoneStack = [] // Undone operations for redo
    this.operationIndex = -1
  }

  addOperation(operation) {
    // If we've undone operations and add new ones, clear redo stack
    if (this.operationIndex < this.globalStack.length - 1) {
      this.globalStack = this.globalStack.slice(0, this.operationIndex + 1)
      this.undoneStack = []
    }

    this.globalStack.push(operation)
    this.operationIndex++
    this.undoneStack = []
    return this.operationIndex
  }

  undo() {
    if (this.operationIndex >= 0) {
      const operation = this.globalStack[this.operationIndex]
      this.undoneStack.push(operation)
      this.operationIndex--
      return operation
    }
    return null
  }

  redo() {
    if (this.undoneStack.length > 0) {
      this.operationIndex++
      return this.undoneStack.pop()
    }
    return null
  }

  getVisibleOperations() {
    return this.globalStack.slice(0, this.operationIndex + 1)
  }

  clear() {
    this.globalStack = []
    this.undoneStack = []
    this.operationIndex = -1
  }

  canUndo() {
    return this.operationIndex >= 0
  }

  canRedo() {
    return this.undoneStack.length > 0
  }

  getState() {
    return {
      operationIndex: this.operationIndex,
      totalOperations: this.globalStack.length,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
    }
  }
}

const undoRedoManager = new UndoRedoManager()
const operationMap = new Map() // For deduplication

wss.on("connection", (ws) => {
  const userId = userIdCounter++
  const user = new DrawingUser(ws, userId)
  users.set(userId, user)

  console.log(`User ${userId} connected. Total users: ${users.size}`)

  user.send({
    type: "init",
    userId: userId,
    color: user.color,
    operations: undoRedoManager.getVisibleOperations(),
    serverTime: Date.now(),
    undoRedoState: undoRedoManager.getState(),
    users: Array.from(users.values()).map((u) => u.getPresenceInfo()),
    totalConnectedUsers: users.size,
  })

  broadcastExcept(userId, {
    type: "user-joined",
    userId: userId,
    color: user.color,
    presenceInfo: user.getPresenceInfo(),
    totalUsers: users.size,
  })

  broadcast({
    type: "user-count-update",
    totalUsers: users.size,
  })

  ws.on("message", (rawData) => {
    try {
      const data = JSON.parse(rawData)
      user.updateActivity()
      handleMessage(userId, data, user)
    } catch (err) {
      console.error("Invalid message:", err)
    }
  })

  ws.on("close", () => {
    users.delete(userId)
    console.log(`User ${userId} disconnected. Total users: ${users.size}`)

    broadcast({
      type: "user-left",
      userId: userId,
      totalUsers: users.size,
    })

    broadcast({
      type: "user-count-update",
      totalUsers: users.size,
    })
  })

  ws.on("error", (err) => {
    console.error("WebSocket error:", err)
    users.delete(userId)
  })
})

function handleMessage(userId, data, user) {
  switch (data.type) {
    case "draw":
      const operation = new DrawOperation(userId, Date.now(), {
        type: "draw",
        startX: data.startX,
        startY: data.startY,
        endX: data.endX,
        endY: data.endY,
        color: data.color,
        width: data.width,
        isEraser: data.isEraser,
      })

      if (!operationMap.has(operation.id)) {
        operationMap.set(operation.id, operation)

        undoRedoManager.addOperation(operation)

        broadcast({
          type: "draw",
          operationId: operation.id,
          userId: userId,
          userColor: user.color,
          ...operation.action,
          undoRedoState: undoRedoManager.getState(),
        })
      }
      break

    case "draw-ack":
      break

    case "cursor":
      user.cursorX = data.x
      user.cursorY = data.y
      user.isDrawing = data.isDrawing

      broadcastExcept(userId, {
        type: "cursor",
        userId: userId,
        x: data.x,
        y: data.y,
        isDrawing: data.isDrawing,
        cursorColor: user.color,
      })
      break

    case "presence":
      user.updateActivity()
      broadcast({
        type: "presence-update",
        userId: userId,
        presenceInfo: user.getPresenceInfo(),
      })
      break

    case "undo":
      const undoneOp = undoRedoManager.undo()
      if (undoneOp) {
        broadcast({
          type: "redraw",
          operations: undoRedoManager.getVisibleOperations(),
          undoRedoState: undoRedoManager.getState(),
          undoByUserId: userId,
        })
      }
      break

    case "redo":
      const redoneOp = undoRedoManager.redo()
      if (redoneOp) {
        broadcast({
          type: "redraw",
          operations: undoRedoManager.getVisibleOperations(),
          undoRedoState: undoRedoManager.getState(),
          redoByUserId: userId,
        })
      }
      break

    case "clear":
      undoRedoManager.clear()
      operationMap.clear()
      broadcast({
        type: "clear",
        clearedByUserId: userId,
        undoRedoState: undoRedoManager.getState(),
      })
      break
  }
}

function broadcast(data) {
  users.forEach((user) => {
    user.send(data)
  })
}

function broadcastExcept(userId, data) {
  users.forEach((user, id) => {
    if (id !== userId) {
      user.send(data)
    }
  })
}

const PORT = process.env.PORT || 3000
server.listen(PORT, () => {
  console.log(`Drawing server running on http://localhost:${PORT}`)
})
