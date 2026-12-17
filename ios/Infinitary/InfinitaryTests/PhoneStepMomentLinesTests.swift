import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// The merge card's step lines on the iPhone, as the Mac's `stepMomentLines` draws them (INF-14081's approved plan, part
/// step-moment: "Strips show the pick"): a step waiting for a tag or an outside event says so under it, and a step that
/// waits only for the merge adds nothing, since the lead already says it. Android's `StepMomentLinesTest` reads the same
/// steps.
final class PhoneStepMomentLinesTests: XCTestCase {
    private func lines(_ step: String) throws -> [String] {
        PhoneAfterMerge.stepMomentLines(try JSONDecoder().decode(PhoneJSON.self, from: Data(step.utf8)))
    }

    func testATagStepNamesItsExpressionAndAnEventStepItsEvent() throws {
        XCTAssertEqual(try lines(#"{"id":"tell","moment":"tag","moment_tag":"^v[0-9]"}"#),
                       [PhoneMessages.planStepAsksAfter(need: PhoneMessages.planNeedTagMatching(expression: "^v[0-9]"))])
        XCTAssertEqual(try lines(#"{"id":"tell","moment":"tag"}"#),
                       [PhoneMessages.planStepAsksAfter(need: PhoneMessages.planNeedTag())])
        XCTAssertEqual(
            try lines(#"{"id":"tell","waits_for":{"integration":"github","event":"deployment_status","why":"the production deploy run"}}"#),
            [PhoneMessages.planStepAsksAfter(need: PhoneMessages.planNeedEvent(event: "the production deploy run"))])
    }

    func testAStepAtTheMergeOrWithNoMomentAddsNoLine() throws {
        XCTAssertEqual(try lines(#"{"id":"tell","at_merge":true}"#), [])
        XCTAssertEqual(try lines(#"{"id":"tell"}"#), [])
    }
}
