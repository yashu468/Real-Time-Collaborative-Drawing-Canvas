class DrawingApp {
  constructor() {
    // Canvas and WebSocket
    this.canvas = document.getElementById("drawingCanvas")
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true })
    this.ws = null

    // User state
    this.userId = null
    this.userColor = "#000000"
    this.users = new Map()

    // Drawing state
    this.isDrawing = false
    this.tool = "brush"
    this.strokeWidth = 3
    this.currentColor = "#000000"

    this.drawingHistory = []
    this.historyStep = -1
    this.isRemoteDrawing = false
    this.undoRedoState = {
      canUndo: false,
      canRedo: false,
    }

    // Remote cursors
    this.remoteCursors = new Map()
    this.cursorsOverlay = document.getElementById("cursorsOverlay")

    this.pendingOperations = new Map()
    this.acknowledgedOperations = new Set()
    this.operationQueue = []
    this.isProcessingQueue = false

    this.userActivityTimeouts = new Map()
    this.userPresenceCache = new Map()
    this.presenceUpdateInterval = null

    this.init()
  }

  init() {
    this.setupCanvas()
    this.setupEventListeners()
    this.connectWebSocket()
    this.startPresenceHeartbeat()
  }

  setupCanvas() {
    this.resizeCanvas()
    window.addEventListener("resize", () => this.resizeCanvas())
  }

  resizeCanvas() {
    const rect = this.canvas.parentElement.getBoundingClientRect()
    this.canvas.width = rect.width
    this.canvas.height = rect.height
    this.redrawCanvas()
  }

  setupEventListeners() {
    document.getElementById("brushTool").addEventListener("click", () => this.selectTool("brush"))
    document.getElementById("eraserTool").addEventListener("click", () => this.selectTool("eraser"))

    document.getElementById("colorPicker").addEventListener("change", (e) => {
      this.currentColor = e.target.value
      document.getElementById("colorDisplay").style.backgroundColor = this.currentColor
    })

    document.getElementById("strokeWidth").addEventListener("input", (e) => {
      this.strokeWidth = Number.parseInt(e.target.value)
      document.getElementById("strokeValue").textContent = `${this.strokeWidth}px`
    })

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "z") {
        e.preventDefault()
        if (e.shiftKey) {
          this.redo()
        } else {
          this.undo()
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "y") {
        e.preventDefault()
        this.redo()
      }
    })

    document.getElementById("undoBtn").addEventListener("click", () => this.undo())
    document.getElementById("redoBtn").addEventListener("click", () => this.redo())
    document.getElementById("clearBtn").addEventListener("click", () => this.clear())

    this.canvas.addEventListener("mousedown", (e) => this.startDrawing(e))
    this.canvas.addEventListener("mousemove", (e) => this.draw(e))
    this.canvas.addEventListener("mouseup", () => this.stopDrawing())
    this.canvas.addEventListener("mouseleave", () => this.stopDrawing())

    this.canvas.addEventListener("touchstart", (e) => this.handleTouch(e, "start"))
    this.canvas.addEventListener("touchmove", (e) => this.handleTouch(e, "move"))
    this.canvas.addEventListener("touchend", (e) => this.handleTouch(e, "end"))
  }

  selectTool(tool) {
    this.tool = tool
    document.querySelectorAll(".tool-btn").forEach((btn) => btn.classList.remove("active"))
    if (tool === "brush") {
      document.getElementById("brushTool").classList.add("active")
    } else {
      document.getElementById("eraserTool").classList.add("active")
    }
  }

  connectWebSocket() {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:"
    this.ws = new WebSocket(`${protocol}//${window.location.host}`)

    this.ws.addEventListener("open", () => {
      console.log("Connected to server")
    })

    this.ws.addEventListener("message", (event) => {
      this.handleMessage(JSON.parse(event.data))
    })

    this.ws.addEventListener("close", () => {
      console.log("Disconnected from server")
      document.getElementById("userIdDisplay").textContent = "Disconnected"
    })
  }

  handleMessage(data) {
    switch (data.type) {
      case "init":
        this.userId = data.userId
        this.userColor = data.color
        document.getElementById("userIdDisplay").textContent = `User #${this.userId}`
        document.getElementById("colorDisplay").style.backgroundColor = this.userColor

        this.drawingHistory = data.operations
        this.historyStep = data.operations.length - 1
        this.serverTime = data.serverTime
        this.undoRedoState = data.undoRedoState
        this.redrawCanvas()

        data.users.forEach((user) => {
          this.users.set(user.id, user)
          this.userPresenceCache.set(user.id, user)
        })
        this.updateUsersList()
        this.updateUndoRedoButtons()
        break

      case "user-joined":
        const newUserInfo = data.presenceInfo || {
          id: data.userId,
          color: data.color,
          cursorX: 0,
          cursorY: 0,
          isDrawing: false,
        }
        this.users.set(data.userId, newUserInfo)
        this.userPresenceCache.set(data.userId, newUserInfo)

        this.showUserNotification(`User #${data.userId} joined`, data.color)
        this.updateUsersList()
        break

      case "user-left":
        this.users.delete(data.userId)
        this.userPresenceCache.delete(data.userId)
        this.removeCursor(data.userId)
        this.showUserNotification(`User #${data.userId} left`, "#999999")
        this.updateUsersList()
        break

      case "user-count-update":
        document.getElementById("userCount").textContent = `${data.totalUsers} user${data.totalUsers !== 1 ? "s" : ""}`
        break

      case "draw":
        if (!this.acknowledgedOperations.has(data.operationId)) {
          this.acknowledgedOperations.add(data.operationId)

          if (data.userId !== this.userId) {
            this.isRemoteDrawing = true
            this.drawLine(data.startX, data.startY, data.endX, data.endY, data.color, data.width, data.isEraser)
            this.isRemoteDrawing = false
          }

          this.drawingHistory.push({
            id: data.operationId,
            userId: data.userId,
            timestamp: Date.now(),
            action: {
              type: "draw",
              startX: data.startX,
              startY: data.startY,
              endX: data.endX,
              endY: data.endY,
              color: data.color,
              width: data.width,
              isEraser: data.isEraser,
            },
          })
          this.historyStep++

          if (data.undoRedoState) {
            this.undoRedoState = data.undoRedoState
          }
          this.updateUndoRedoButtons()
        }
        break

      case "cursor":
        this.updateRemoteCursor(data.userId, data.x, data.y, data.isDrawing, data.cursorColor)
        break

      case "presence-update":
        this.userPresenceCache.set(data.userId, data.presenceInfo)
        this.users.set(data.userId, data.presenceInfo)
        this.updateUsersList()
        break

      case "redraw":
        this.drawingHistory = data.operations
        this.historyStep = data.operations.length - 1
        this.redrawCanvas()

        if (data.undoRedoState) {
          this.undoRedoState = data.undoRedoState
        }

        // Show notification about who triggered the undo/redo
        if (data.undoByUserId) {
          const userName = data.undoByUserId === this.userId ? "You" : `User #${data.undoByUserId}`
          this.showSystemNotification(`${userName} undid an action`)
        }
        if (data.redoByUserId) {
          const userName = data.redoByUserId === this.userId ? "You" : `User #${data.redoByUserId}`
          this.showSystemNotification(`${userName} redid an action`)
        }

        this.updateUndoRedoButtons()
        break

      case "clear":
        this.drawingHistory = []
        this.historyStep = -1
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)

        if (data.undoRedoState) {
          this.undoRedoState = data.undoRedoState
        }

        if (data.clearedByUserId && data.clearedByUserId !== this.userId) {
          this.showSystemNotification(`User #${data.clearedByUserId} cleared the canvas`)
        }

        this.updateUndoRedoButtons()
        break
    }
  }

  startDrawing(e) {
    if (e.button !== 0) return
    this.isDrawing = true
    const pos = this.getMousePos(e)
    this.sendCursor(pos.x, pos.y, true)
  }

  draw(e) {
    if (!this.isDrawing) {
      const pos = this.getMousePos(e)
      this.sendCursor(pos.x, pos.y, false)
      return
    }

    const pos = this.getMousePos(e)
    const lastPos = this.lastPos || pos

    this.drawLine(lastPos.x, lastPos.y, pos.x, pos.y, this.currentColor, this.strokeWidth, this.tool === "eraser")

    const drawData = {
      startX: lastPos.x,
      startY: lastPos.y,
      endX: pos.x,
      endY: pos.y,
      color: this.tool === "eraser" ? "white" : this.currentColor,
      width: this.strokeWidth,
      isEraser: this.tool === "eraser",
    }

    this.ws.send(
      JSON.stringify({
        type: "draw",
        ...drawData,
      }),
    )

    this.lastPos = pos
    this.sendCursor(pos.x, pos.y, true)
  }

  stopDrawing() {
    if (this.isDrawing) {
      this.isDrawing = false
      this.lastPos = null
      this.sendCursor(0, 0, false)
    }
  }

  handleTouch(e, type) {
    e.preventDefault()
    if (e.touches.length === 0) return

    const touch = e.touches[0]
    const mouseEvent = new MouseEvent(type === "start" ? "mousedown" : type === "move" ? "mousemove" : "mouseup", {
      clientX: touch.clientX,
      clientY: touch.clientY,
    })

    this.canvas.dispatchEvent(mouseEvent)
  }

  drawLine(startX, startY, endX, endY, color, width, isEraser) {
    this.ctx.lineWidth = width
    this.ctx.lineCap = "round"
    this.ctx.lineJoin = "round"

    if (isEraser) {
      this.ctx.clearRect(startX - width / 2, startY - width / 2, width, width)
      this.ctx.clearRect(endX - width / 2, endY - width / 2, width, width)
      this.ctx.strokeStyle = "rgba(0,0,0,0)"
      this.ctx.globalCompositeOperation = "destination-out"
    } else {
      this.ctx.strokeStyle = color
      this.ctx.globalCompositeOperation = "source-over"
    }

    this.ctx.beginPath()
    this.ctx.moveTo(startX, startY)
    this.ctx.lineTo(endX, endY)
    this.ctx.stroke()
    this.ctx.globalCompositeOperation = "source-over"
  }

  undo() {
    if (this.undoRedoState.canUndo) {
      this.ws.send(JSON.stringify({ type: "undo" }))
    }
  }

  redo() {
    if (this.undoRedoState.canRedo) {
      this.ws.send(JSON.stringify({ type: "redo" }))
    }
  }

  clear() {
    if (confirm("Are you sure you want to clear the canvas?")) {
      this.ws.send(JSON.stringify({ type: "clear" }))
    }
  }

  redrawCanvas() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)

    for (let i = 0; i <= this.historyStep && i < this.drawingHistory.length; i++) {
      const item = this.drawingHistory[i]
      const action = item.action || item
      if (action.type === "draw") {
        this.drawLine(
          action.startX,
          action.startY,
          action.endX,
          action.endY,
          action.color,
          action.width,
          action.isEraser,
        )
      }
    }
  }

  updateUndoRedoButtons() {
    document.getElementById("undoBtn").disabled = !this.undoRedoState.canUndo
    document.getElementById("redoBtn").disabled = !this.undoRedoState.canRedo
  }

  updateRemoteCursor(userId, x, y, isDrawing, cursorColor) {
    const user = this.users.get(userId)
    const color = cursorColor || user?.color || "#999999"

    if (!this.remoteCursors.has(userId)) {
      const cursor = document.createElement("div")
      cursor.className = "remote-cursor"
      cursor.innerHTML = `
        <div class="cursor-arrow" style="border-top-color: ${color}"></div>
        <div class="cursor-label" style="background-color: ${color}">User #${userId}</div>
      `
      this.cursorsOverlay.appendChild(cursor)
      this.remoteCursors.set(userId, cursor)
    }

    const cursor = this.remoteCursors.get(userId)
    cursor.style.left = x + "px"
    cursor.style.top = y + "px"
    cursor.classList.toggle("active", isDrawing)

    if (this.userActivityTimeouts.has(userId)) {
      clearTimeout(this.userActivityTimeouts.get(userId))
    }

    if (isDrawing) {
      const timeout = setTimeout(() => {
        cursor.classList.remove("active")
      }, 3000)
      this.userActivityTimeouts.set(userId, timeout)
    }
  }

  removeCursor(userId) {
    const cursor = this.remoteCursors.get(userId)
    if (cursor) {
      cursor.remove()
      this.remoteCursors.delete(userId)
    }

    if (this.userActivityTimeouts.has(userId)) {
      clearTimeout(this.userActivityTimeouts.get(userId))
      this.userActivityTimeouts.delete(userId)
    }
  }

  sendCursor(x, y, isDrawing) {
    this.ws.send(
      JSON.stringify({
        type: "cursor",
        x: Math.round(x),
        y: Math.round(y),
        isDrawing: isDrawing,
      }),
    )
  }

  updateUsersList() {
    const usersList = document.getElementById("usersList")
    const count = this.users.size
    document.getElementById("userCount").textContent = `${count} user${count !== 1 ? "s" : ""}`

    usersList.innerHTML = ""
    this.users.forEach((user) => {
      const item = document.createElement("div")
      item.className = "user-item"
      const isYou = user.id === this.userId
      item.innerHTML = `
        <div class="user-color" style="background-color: ${user.color}"></div>
        <span>#${user.id}${isYou ? " (You)" : ""}</span>
      `
      usersList.appendChild(item)
    })
  }

  getMousePos(e) {
    const rect = this.canvas.getBoundingClientRect()
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    }
  }

  startPresenceHeartbeat() {
    this.presenceUpdateInterval = setInterval(() => {
      if (this.ws && this.ws.readyState === 1) {
        this.ws.send(
          JSON.stringify({
            type: "presence",
          }),
        )
      }
    }, 30000)
  }

  showUserNotification(message, color) {
    const notification = document.createElement("div")
    notification.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      background-color: ${color};
      color: white;
      padding: 12px 16px;
      border-radius: 6px;
      font-size: 14px;
      z-index: 1000;
      animation: slideIn 0.3s ease-out;
    `
    notification.textContent = message

    document.body.appendChild(notification)

    setTimeout(() => {
      notification.style.animation = "slideOut 0.3s ease-in"
      setTimeout(() => notification.remove(), 300)
    }, 3000)
  }

  showSystemNotification(message) {
    const notification = document.createElement("div")
    notification.style.cssText = `
      position: fixed;
      bottom: 80px;
      right: 20px;
      background-color: #34495e;
      color: white;
      padding: 10px 14px;
      border-radius: 6px;
      font-size: 12px;
      z-index: 999;
      opacity: 0.8;
      animation: slideIn 0.3s ease-out;
    `
    notification.textContent = message

    document.body.appendChild(notification)

    setTimeout(() => {
      notification.style.animation = "slideOut 0.3s ease-in"
      setTimeout(() => notification.remove(), 300)
    }, 2500)
  }
}

// Initialize app when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    new DrawingApp()
  })
} else {
  new DrawingApp()
}
