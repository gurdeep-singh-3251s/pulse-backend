const swaggerJsdoc = require('swagger-jsdoc');

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'PULSE API',
      version: '1.0.0',
      description: 'Video Upload, Sensitivity Processing & Streaming API',
    },
    servers: [{ url: 'http://localhost:5000', description: 'Development server' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        User: {
          type: 'object',
          properties: {
            _id: { type: 'string' },
            name: { type: 'string' },
            email: { type: 'string' },
            role: { type: 'string', enum: ['viewer', 'editor', 'admin'] },
            organisation: { type: 'string' },
          },
        },
        Video: {
          type: 'object',
          properties: {
            _id: { type: 'string' },
            title: { type: 'string' },
            originalName: { type: 'string' },
            mimetype: { type: 'string' },
            size: { type: 'number' },
            duration: { type: 'number' },
            storageType: { type: 'string', enum: ['cloudflare', 'local'] },
            cfPlaybackUrl: { type: 'string' },
            cfThumbnailUrl: { type: 'string' },
            thumbnailPath: { type: 'string' },
            frames: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  time: { type: 'number' },
                  path: { type: 'string' },
                },
              },
            },
            status: { type: 'string', enum: ['uploading', 'processing', 'safe', 'flagged', 'error'] },
            processingProgress: { type: 'number' },
            sensitivityScore: { type: 'number' },
            sensitivityDetails: { type: 'object' },
            tags: { type: 'array', items: { type: 'string' } },
            owner: { $ref: '#/components/schemas/User' },
            organisation: { type: 'string' },
            views: { type: 'number' },
            likesCount: { type: 'number' },
            isLiked: { type: 'boolean' },
            description: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        AuthResponse: {
          type: 'object',
          properties: {
            token: { type: 'string' },
            user: { $ref: '#/components/schemas/User' },
          },
        },
        Error: {
          type: 'object',
          properties: {
            message: { type: 'string' },
          },
        },
        Stats: {
          type: 'object',
          properties: {
            totalVideos: { type: 'number' },
            safeVideos: { type: 'number' },
            flaggedVideos: { type: 'number' },
            processingVideos: { type: 'number' },
            totalUsers: { type: 'number' },
          },
        },
      },
    },
    security: [{ bearerAuth: [] }],
  },
  apis: ['./src/routes/*.js'],
};

module.exports = swaggerJsdoc(options);
