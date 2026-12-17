//! `veloq dash`: the library in the terminal, over the kept pairing.
//!
//! The dashboard reads and never writes, and every figure it shows is one the
//! phone answered; it computes none. [`link`] holds the connection on a thread
//! of its own, [`app`] keeps what was answered and which tab is open, and each
//! module under [`tabs`] names what one tab asks for and draws it.

pub mod app;
pub mod asks;
pub mod figures;
pub mod link;
pub mod palette;
pub mod parts;
pub mod tabs;

use std::time::{Duration, Instant};

/// The terminal library a [`Session`] draws with, for a caller with a screen of its own.
pub use ratatui;
use ratatui::Frame;
use ratatui::Terminal;
use ratatui::backend::Backend;
use ratatui::crossterm::event::{
    self, DisableMouseCapture, EnableMouseCapture, Event, KeyEvent, KeyEventKind, MouseEvent,
};
use ratatui::crossterm::execute;

use crate::copy::HeldCopy;
use app::App;
use link::{Dial, Keeper, Pace, State};
use palette::Palette;

/// The longest the screen waits for a key before it looks at the link.
const TURN: Duration = Duration::from_millis(25);

/// How long an open connection gets to tell the phone it is closing.
const FAREWELL: Duration = Duration::from_millis(500);

/// A dashboard and its link, with no terminal of its own.
pub struct Session {
    app: App,
    keeper: Keeper,
    changed: bool,
}

impl Session {
    /// A dashboard dialling through `dial`, opening from `copy` and keeping its
    /// answers there when there is one, with `clock` naming the seconds now in
    /// UTC and on the computer's wall.
    pub fn new<D: Dial>(
        dial: D,
        pace: Pace,
        copy: Option<HeldCopy>,
        clock: impl Fn() -> (i64, i64) + 'static,
    ) -> Self {
        let place = copy.as_ref().map(|copy| copy.place().clone());
        Self {
            keeper: Keeper::start(dial, pace, &place.unwrap_or_default()),
            app: App::new(copy, clock),
            changed: true,
        }
    }

    pub fn key(&mut self, key: KeyEvent) {
        self.changed = true;
        if let Some(order) = self.app.key(key) {
            self.keeper.order(order);
        }
    }

    pub fn mouse(&mut self, event: MouseEvent) {
        self.changed |= self.app.mouse(event);
    }

    /// Draw in `palette`'s colours.
    pub fn paint(&mut self, palette: Palette) {
        self.app.paint(palette);
        self.changed = true;
    }

    /// Whether the terminal is to report the mouse, which the athlete turns off
    /// to select text.
    #[must_use]
    pub fn wants_mouse(&self) -> bool {
        self.app.wants_mouse()
    }

    /// Draw a frame on `terminal` if anything changed since the last, and say
    /// whether one was drawn.
    ///
    /// # Errors
    ///
    /// When the terminal cannot be drawn on.
    pub fn render<B: Backend>(&mut self, terminal: &mut Terminal<B>) -> Result<bool, B::Error> {
        if !std::mem::take(&mut self.changed) {
            return Ok(false);
        }
        terminal.draw(|frame| self.draw(frame))?;
        Ok(true)
    }

    /// Take what the link has to say, waiting at most `wait` for the first of
    /// it, then order what the open tab lacks.
    pub fn step(&mut self, wait: Duration) {
        let mut wait = wait;
        while let Some(news) = self.keeper.news(wait) {
            self.changed |= self.app.take(news);
            wait = Duration::ZERO;
        }
        self.changed |= self.app.tick(Instant::now());
        self.changed |= self.app.recall();
        if let Some(order) = self.app.wants() {
            self.keeper.order(order);
        }
    }

    pub fn draw(&self, frame: &mut Frame) {
        self.app.draw(frame);
    }

    #[must_use]
    pub fn quitting(&self) -> bool {
        self.app.quitting()
    }

    /// Whether the open tab holds every answer it asks for.
    #[must_use]
    pub fn settled(&self) -> bool {
        self.app.settled()
    }

    /// End the link. Only a connection that is up is waited for, and briefly.
    pub fn close(self) {
        let wait = if *self.app.link() == State::Online {
            FAREWELL
        } else {
            Duration::ZERO
        };
        self.keeper.close(wait);
    }
}

/// Run the dashboard on this terminal until the athlete quits, over the answers
/// in `copy` when one is kept, taking the mouse's clicks unless `mouse` is off.
///
/// # Errors
///
/// When the terminal cannot be drawn on or read.
pub fn run<D: Dial>(
    dial: D,
    copy: Option<HeldCopy>,
    clock: impl Fn() -> (i64, i64) + 'static,
    mouse: bool,
) -> std::io::Result<()> {
    let mut terminal = ratatui::try_init()?;
    // The hook the terminal set up restores it; the mouse is this run's to let go.
    let restore = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        let _ = execute!(std::io::stdout(), DisableMouseCapture);
        restore(panic);
    }));
    let mut session = Session::new(dial, Pace::default(), copy, clock);
    session.paint(Palette::from_env(|name| std::env::var(name).ok()));
    session.app.set_mouse(mouse);
    let mut captured = false;
    let ended = (|| {
        while !session.quitting() {
            if session.wants_mouse() != captured {
                captured = session.wants_mouse();
                if captured {
                    execute!(std::io::stdout(), EnableMouseCapture)?;
                } else {
                    execute!(std::io::stdout(), DisableMouseCapture)?;
                }
            }
            session.render(&mut terminal)?;
            // A key ends the wait, so it is drawn on the next frame.
            let mut wait = TURN;
            while event::poll(wait)? {
                wait = Duration::ZERO;
                match event::read()? {
                    Event::Key(key) if key.kind != KeyEventKind::Release => session.key(key),
                    Event::Mouse(mouse) => session.mouse(mouse),
                    _ => session.changed = true,
                }
            }
            session.step(Duration::ZERO);
        }
        Ok(())
    })();
    if captured {
        let _ = execute!(std::io::stdout(), DisableMouseCapture);
    }
    ratatui::restore();
    session.close();
    ended
}
