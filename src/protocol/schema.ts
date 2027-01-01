export const protocolVersion = 5;

export const scopeSchema = {
  "union": [
    {
      "object": {
        "type": {
          "enum": [
            "global"
          ]
        },
        "userId": {
          "nullable": "string"
        },
        "session": {
          "nullable": "string"
        },
        "agent": {
          "nullable": "string"
        }
      }
    },
    {
      "object": {
        "type": {
          "enum": [
            "user"
          ]
        },
        "userId": "string",
        "session": {
          "nullable": "string"
        },
        "agent": {
          "nullable": "string"
        }
      }
    },
    {
      "object": {
        "type": {
          "enum": [
            "session"
          ]
        },
        "userId": "string",
        "session": "string",
        "agent": {
          "nullable": "string"
        }
      }
    },
    {
      "object": {
        "type": {
          "enum": [
            "agent"
          ]
        },
        "userId": "string",
        "session": "string",
        "agent": "string"
      }
    }
  ]
} as const;

export const frameSchemas = {
  "hello": {
    "version": "integer",
    "seq": "integer",
    "productVersion": "string",
    "cwd": "string"
  },
  "request": {
    "seq": "integer",
    "sessionId": { "nullable": "string" },
    "agentId": { "nullable": "string" },
    "raw": "string"
  },
  "request_accepted": { "seq": "integer", "scope": scopeSchema, "requestId": { "nullable": "string" } },
  "decline_vetoes": { "seq": "integer", "sessionId": "string" },
  "complete": {
    "raw": "string",
    "seq": "integer"
  },
  "hint": {
    "raw": "string",
    "seq": "integer"
  },
  "input": {
    "seq": "integer",
    "raw": "string"
  },
  "cancel": { "seq": "integer", "targetSeq": "integer" },
  "cancel_result": { "status": { "enum": ["CANCELLED", "REJECTED", "NO_ACTIVE_REQUEST"] }, "seq": "integer" },
  "bye": {},
  "heartbeat": {},
  "welcome": {
    "version": "integer",
    "seq": "integer",
    "productVersion": "string"
  },
  "complete_result": {
    "candidates": {
      "array": {
        "nullable": {
          "object": {
            "value": "string",
            "description": {
              "nullable": "string"
            },
            "group": {
              "nullable": "string"
            }
          }
        }
      }
    },
    "seq": "integer"
  },
  "hint_result": {
    "hint": {
      "object": {
        "placeholder": {
          "nullable": "string"
        },
        "description": {
          "nullable": "string"
        }
      }
    },
    "seq": "integer"
  },
  "done": {
    "seq": "integer",
    "username": { "nullable": "string" },
    "requestId": {
      "nullable": "string"
    },
    "turnNumber": "integer",
    "content": {
      "nullable": "string"
    },
    "scope": scopeSchema
  },
  "error": {
    "code": { "nullable": "string" },
    "username": { "nullable": "string" },
    "content": "string",
    "seq": "integer",
    "requestId": {
      "nullable": "string"
    },
    "turnNumber": "integer",
    "scope": scopeSchema
  },
  "prompt": {
    "seq": "integer",
    "content": "string",
    "mask": "boolean"
  },
  "terminate": {
    "reason": {
      "nullable": "string"
    }
  },
  "heartbeat_ack": {
    "timestamp": "string"
  },
  "veto": {
    "seq": "integer",
    "callId": "string",
    "tool": "string",
    "scenario": "string",
    "options": {
      "array": "string"
    },
    "args": {
      "map": {
        "nullable": "json"
      }
    },
    "danger": { "nullable": { "enum": ["SAFE", "ELEVATED", "DANGEROUS", "CRITICAL"] } },
    "relevance": { "nullable": { "enum": ["HIGH", "MEDIUM", "LOW"] } },
    "scope": scopeSchema.union[3]
  },
  "veto_result": {
    "callId": "string",
    "option": "string",
    "seq": "integer",
    "scope": scopeSchema.union[3]
  },
  "action": { "scope": scopeSchema.union[2], "resources": { "array": "string" } },
  "plugin_action": { "scope": scopeSchema.union[2], "topic": "string", "data": { "map": { "nullable": "json" } } },
  "delta": {
    "sequence": "integer",
    "emittedAt": "string",
    "data": {
      "union": [
        { "object": { "type": { "enum": ["progress"] }, "content": "string", "percent": "integer" } },
        {
          "object": {
            "type": {
              "enum": [
                "notice"
              ]
            },
            "level": { "enum": ["INFO", "WARNING", "ERROR"] },
            "text": "string"
          }
        },
        {
          "object": {
            "type": {
              "enum": [
                "token_usage"
              ]
            },
            "modelCallId": "string",
            "inputTokens": "integer",
            "outputTokens": "integer",
            "cacheReadInputTokens": {
              "nullable": "integer"
            },
            "cacheCreationInputTokens": {
              "nullable": "integer"
            },
            "contextMaxTokens": "integer",
            "model": {
              "nullable": "string"
            },
            "provider": {
              "nullable": "string"
            },
            "purpose": {
              "nullable": "string"
            },
            "turnNumber": "integer"
          }
        },
        {
          "object": {
            "type": {
              "enum": [
                "thought"
              ]
            },
            "text": "string",
            "turnNumber": "integer"
          }
        },
        {
          "object": {
            "type": {
              "enum": [
                "message"
              ]
            },
            "text": "string",
            "turnNumber": "integer"
          }
        },
        {
          "object": {
            "type": {
              "enum": [
                "tool_call"
              ]
            },
            "callId": {
              "nullable": "string"
            },
            "tool": "string",
            "args": {
              "map": {
                "nullable": "json"
              }
            },
            "turnNumber": "integer"
          }
        },
        {
          "object": {
            "type": {
              "enum": [
                "tool_result"
              ]
            },
            "callId": {
              "nullable": "string"
            },
            "text": "string",
            "success": "boolean",
            "turnNumber": "integer"
          }
        },
      ]
    },
    "scope": scopeSchema
  }
} as const;
