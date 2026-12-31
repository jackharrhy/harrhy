// Modified for Footbag from SFML 2.6.2 examples/tennis/Tennis.cpp.
// Copyright (C) 2007-2023 Laurent Gomila. See LICENSE.txt and docs/README.md.
constexpr int W = 400, H = 300;
#include "example.hpp"

namespace
{
constexpr float pi = 3.14159f;
constexpr float gameWidth = 800.f, gameHeight = 600.f;
constexpr float ballRadius = 10.f, paddleSpeed = 400.f, ballSpeed = 400.f;
const sf::Vector2f paddleSize(25, 100);
const sf::Time AITime = sf::seconds(0.1f);

sf::SoundBuffer ballSoundBuffer;
sf::Sound ballSound;
sf::RectangleShape leftPaddle, rightPaddle;
sf::CircleShape ball;
sf::Clock gameClock, AITimer;
float rightPaddleSpeed, ballAngle;
bool isPlaying;
unsigned seed;
const char *message;

unsigned randomBelow(unsigned n)
{
    seed = seed * 1664525u + 1013904223u;
    return (seed >> 8) % n;
}

void serve()
{
    isPlaying = true;
    gameClock.restart();
    AITimer.restart();
    rightPaddleSpeed = 0.f;
    leftPaddle.setPosition(10.f + paddleSize.x / 2.f, gameHeight / 2.f);
    rightPaddle.setPosition(gameWidth - 10.f - paddleSize.x / 2.f, gameHeight / 2.f);
    ball.setPosition(gameWidth / 2.f, gameHeight / 2.f);

    // Sample the whole degrees passing the original |cos(angle)| >= 0.7 test.
    const unsigned draw = randomBelow(182);
    ballAngle = (float(draw % 91) - 45.f + (draw >= 91 ? 180.f : 0.f)) * pi / 180.f;
}

void centered(int y, const char *text, unsigned color, int scale)
{
    int length = 0;
    while (text[length])
        ++length;
    label(window, int(gameWidth / 2) - length * 4 * scale, y, text, color, scale);
}
} // namespace

bool setup()
{
    window.setView(sf::View(sf::FloatRect(0, 0, gameWidth, gameHeight)));
    if (!ballSoundBuffer.loadFromFile("ball.wav"))
        return false;
    ballSound.setBuffer(ballSoundBuffer);

    leftPaddle.setSize(paddleSize - sf::Vector2f(3, 3));
    leftPaddle.setOutlineThickness(3);
    leftPaddle.setOutlineColor(sf::Color::Black);
    leftPaddle.setFillColor(sf::Color(100, 100, 200));
    leftPaddle.setOrigin(paddleSize / 2.f);

    rightPaddle.setSize(paddleSize - sf::Vector2f(3, 3));
    rightPaddle.setOutlineThickness(3);
    rightPaddle.setOutlineColor(sf::Color::Black);
    rightPaddle.setFillColor(sf::Color(200, 100, 100));
    rightPaddle.setOrigin(paddleSize / 2.f);

    ball.setRadius(ballRadius - 3);
    ball.setOutlineThickness(2);
    ball.setOutlineColor(sf::Color::Black);
    ball.setFillColor(sf::Color::White);
    ball.setOrigin(ballRadius / 2, ballRadius / 2);

    seed = 18;
    isPlaying = false;
    message = "SFML Tennis";
    return true;
}

void frame()
{
    sf::Event event;
    while (window.pollEvent(event))
    {
        if (event.type == sf::Event::KeyPressed && event.key.code == sf::Keyboard::Escape)
        {
            isPlaying = false;
            message = "SFML Tennis";
        }
        if (!isPlaying &&
            ((event.type == sf::Event::KeyPressed && event.key.code == sf::Keyboard::Space) ||
             (event.type == sf::Event::MouseButtonPressed && event.mouseButton.button == sf::Mouse::Left)))
            serve();
    }

    if (isPlaying)
    {
        float deltaTime = gameClock.restart().asSeconds();

        // Move the player's paddle
        if (sf::Keyboard::isKeyPressed(sf::Keyboard::Up) &&
           (leftPaddle.getPosition().y - paddleSize.y / 2 > 5.f))
        {
            leftPaddle.move(0.f, -paddleSpeed * deltaTime);
        }
        if (sf::Keyboard::isKeyPressed(sf::Keyboard::Down) &&
           (leftPaddle.getPosition().y + paddleSize.y / 2 < gameHeight - 5.f))
        {
            leftPaddle.move(0.f, paddleSpeed * deltaTime);
        }

        if (sf::Mouse::isButtonPressed(sf::Mouse::Left))
        {
            sf::Vector2i pos = sf::Mouse::getPosition(window);
            sf::Vector2f mappedPos = window.mapPixelToCoords(pos);
            leftPaddle.setPosition(leftPaddle.getPosition().x, mappedPos.y);
        }

        // Move the computer's paddle
        if (((rightPaddleSpeed < 0.f) && (rightPaddle.getPosition().y - paddleSize.y / 2 > 5.f)) ||
            ((rightPaddleSpeed > 0.f) && (rightPaddle.getPosition().y + paddleSize.y / 2 < gameHeight - 5.f)))
        {
            rightPaddle.move(0.f, rightPaddleSpeed * deltaTime);
        }

        // Update the computer's paddle direction according to the ball position
        if (AITimer.getElapsedTime() > AITime)
        {
            AITimer.restart();
            if (ball.getPosition().y + ballRadius > rightPaddle.getPosition().y + paddleSize.y / 2)
                rightPaddleSpeed = paddleSpeed;
            else if (ball.getPosition().y - ballRadius < rightPaddle.getPosition().y - paddleSize.y / 2)
                rightPaddleSpeed = -paddleSpeed;
            else
                rightPaddleSpeed = 0.f;
        }

        // Move the ball
        float factor = ballSpeed * deltaTime;
        ball.move(fb_detail::cos(ballAngle) * factor, fb_detail::sin(ballAngle) * factor);

        // Check collisions between the ball and the screen
        if (ball.getPosition().x - ballRadius < 0.f)
        {
            isPlaying = false;
            message = "You lost!";
        }
        if (ball.getPosition().x + ballRadius > gameWidth)
        {
            isPlaying = false;
            message = "You won!";
        }
        if (ball.getPosition().y - ballRadius < 0.f)
        {
            ballSound.play();
            ballAngle = -ballAngle;
            ball.setPosition(ball.getPosition().x, ballRadius + 0.1f);
        }
        if (ball.getPosition().y + ballRadius > gameHeight)
        {
            ballSound.play();
            ballAngle = -ballAngle;
            ball.setPosition(ball.getPosition().x, gameHeight - ballRadius - 0.1f);
        }

        // Check the collisions between the ball and the paddles
        // Left Paddle
        if (ball.getPosition().x - ballRadius < leftPaddle.getPosition().x + paddleSize.x / 2 &&
            ball.getPosition().x - ballRadius > leftPaddle.getPosition().x &&
            ball.getPosition().y + ballRadius >= leftPaddle.getPosition().y - paddleSize.y / 2 &&
            ball.getPosition().y - ballRadius <= leftPaddle.getPosition().y + paddleSize.y / 2)
        {
            if (ball.getPosition().y > leftPaddle.getPosition().y)
                ballAngle = pi - ballAngle + static_cast<float>(randomBelow(20)) * pi / 180;
            else
                ballAngle = pi - ballAngle - static_cast<float>(randomBelow(20)) * pi / 180;

            ballSound.play();
            ball.setPosition(leftPaddle.getPosition().x + ballRadius + paddleSize.x / 2 + 0.1f, ball.getPosition().y);
        }

        // Right Paddle
        if (ball.getPosition().x + ballRadius > rightPaddle.getPosition().x - paddleSize.x / 2 &&
            ball.getPosition().x + ballRadius < rightPaddle.getPosition().x &&
            ball.getPosition().y + ballRadius >= rightPaddle.getPosition().y - paddleSize.y / 2 &&
            ball.getPosition().y - ballRadius <= rightPaddle.getPosition().y + paddleSize.y / 2)
        {
            if (ball.getPosition().y > rightPaddle.getPosition().y)
                ballAngle = pi - ballAngle + static_cast<float>(randomBelow(20)) * pi / 180;
            else
                ballAngle = pi - ballAngle - static_cast<float>(randomBelow(20)) * pi / 180;

            ballSound.play();
            ball.setPosition(rightPaddle.getPosition().x - ballRadius - paddleSize.x / 2 - 0.1f, ball.getPosition().y);
        }
    }

    // Clear the window
    window.clear(sf::Color(50, 50, 50));

    if (isPlaying)
    {
        // Draw the paddles and the ball
        window.draw(leftPaddle);
        window.draw(rightPaddle);
        window.draw(ball);
    }
    else
    {
        centered(186, message, 0xffffff, 4);
        centered(308, "Space or click to serve", 0xffffff, 2);
        centered(366, "Up / Down or drag to move", 0xdddddd, 2);
    }
    window.display();
}
